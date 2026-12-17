/**
 * The chat side of a mail approval.
 *
 * A message that leaves the product is put to the person as a card with two buttons, and this module
 * is where those two buttons land. Identity never comes from the payload: a button carries an
 * approval id and yes/no, and who pressed it comes from the Telegram user, resolved through
 * telegram_links. The claim is single-use in Postgres, so a double tap cannot send twice.
 *
 * The send itself is injected (`sendDraft`), so the same code path can be driven in a harness with
 * nothing leaving the machine.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface MailApprovalOptions {
  url: string;
  serviceRoleKey: string;
  /** Required: a path that falls through to the global fetch is a path whose test verdict
   * depends on the network. */
  fetchImpl: FetchLike;
  now?: () => Date;
  /** Sends the approved draft. Injected so a harness can prove the flow without sending mail. */
  sendDraft: (draftId: string, userId: string) => Promise<{ ok: true; messageId?: string | null } | { ok: false; reason: string }>;
}

export interface MailCallback {
  approvalId: string;
  decision: "approved" | "denied";
}

export interface MailDecisionResult {
  ok: boolean;
  reply: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "mail:yes:<id>" / "mail:no:<id>" — anything else is not ours. */
export function parseMailCallback(data: string | null | undefined): MailCallback | null {
  if (!data) return null;
  const match = /^mail:(yes|no):([0-9a-f-]{36})$/i.exec(data.trim());
  if (!match || !UUID.test(match[2])) return null;
  return { approvalId: match[2], decision: match[1].toLowerCase() === "yes" ? "approved" : "denied" };
}

export const MAIL_DENIED_WORDS = "تمام، مش هيتبعت حاجة. المسودة لو كانت اتعملت تفضل زي ما هي.";

export function mailSentWords(subject: string): string {
  const name = String(subject ?? "").trim();
  return name ? `✅ اتبعتت. الموضوع: ${name}` : "✅ اتبعتت.";
}

export function mailFailedWords(reason: string): string {
  const detail = String(reason ?? "").trim();
  return [
    "❌ الرسالة ما اتبعتتش.",
    detail ? `السبب: ${detail}` : "السبب: الخدمة ما أكدتش الإرسال.",
    "مفيش حاجة وصلت للطرف التاني، ولو عايز نجرب تاني قول لي.",
  ].join("\n");
}

export function createMailApprovals(options: MailApprovalOptions) {
  const base = `${options.url.replace(/\/+$/, "")}/rest/v1`;
  const key = options.serviceRoleKey;
  const fetchImpl: FetchLike = options.fetchImpl;
  if (typeof options.fetchImpl !== "function") {
    throw new Error("mail-approval needs an injected fetchImpl: this path must never read over the live network");
  }

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  });

  async function get<T>(path: string): Promise<T[]> {
    const response = await fetchImpl(`${base}${path}`, { headers: headers() });
    if (!response.ok) throw new Error(`mail approval read failed: ${response.status}`);
    const parsed = await response.json();
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  }

  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
    const response = await fetchImpl(`${base}/rpc/${name}`, { method: "POST", headers: headers(), body: JSON.stringify(args) });
    if (!response.ok) return null;
    return (await response.json()) as T;
  }

  async function accountFor(telegramUserId: number | string): Promise<string | null> {
    const rows = await get<{ user_id: string }>(
      `/telegram_links?telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}&revoked_at=is.null&select=user_id&limit=1`,
    );
    return rows[0]?.user_id ?? null;
  }

  async function decide(input: { telegramUserId: number | string; approvalId: string; decision: "approved" | "denied"; chatId?: number | string | null }): Promise<MailDecisionResult> {
    if (!UUID.test(input.approvalId)) return { ok: false, reply: "الكارت ده مش موجود." };

    const userId = await accountFor(input.telegramUserId);
    if (!userId) return { ok: false, reply: "مش عارف حسابك. اربط التليجرام الأول من الموقع." };

    const rows = await get<{ id: string; user_id: string; status: string; draft_id: string; subject: string; expires_at: string }>(
      `/mail_send_approvals?id=eq.${input.approvalId}&select=id,user_id,status,draft_id,subject,expires_at&limit=1`,
    );
    const row = rows[0];
    if (!row) return { ok: false, reply: "الكارت ده مش موجود." };
    if (row.user_id !== userId) return { ok: false, reply: "الكارت ده مش بتاعك." };
    if (row.status !== "pending") return { ok: false, reply: "الكارت ده اتقرر خلاص." };

    // The claim is the gate: one UPDATE out of 'pending', so a second tap gets nothing.
    // The chat is part of the gate: the same person pressing the same id in another chat claims
    // nothing, because the card was posted in one place.
    const numericChat = input.chatId === undefined || input.chatId === null || input.chatId === "" ? null : Number(input.chatId);
    const claim = await rpc<{ claimed: boolean; draft_id?: string; subject?: string }>("mail_send_claim", {
      p_id: input.approvalId,
      p_user_id: userId,
      p_decision: input.decision,
      p_chat_id: Number.isFinite(numericChat as number) ? numericChat : null,
    });
    if (!claim?.claimed) return { ok: false, reply: "الكارت ده اتقرر خلاص." };
    if (input.decision === "denied") return { ok: true, reply: MAIL_DENIED_WORDS };

    const sent = await options.sendDraft(String(claim.draft_id ?? row.draft_id), userId);
    if (sent.ok) {
      await rpc("mail_send_finish", { p_id: input.approvalId, p_user_id: userId, p_status: "sent", p_message_id: sent.messageId ?? null, p_reason: null });
      return { ok: true, reply: mailSentWords(String(claim.subject ?? row.subject ?? "")) };
    }
    await rpc("mail_send_finish", { p_id: input.approvalId, p_user_id: userId, p_status: "failed", p_message_id: null, p_reason: sent.reason });
    return { ok: false, reply: mailFailedWords(sent.reason) };
  }

  return { decide, accountFor };
}
