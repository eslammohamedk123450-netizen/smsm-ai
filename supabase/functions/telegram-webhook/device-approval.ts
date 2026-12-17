/**
 * The chat side of a device approval.
 *
 * A command that changes a machine is put to the person as a card with two buttons. This
 * module is what the two buttons and a typed «موافق / لأ» both land in: it resolves the
 * Telegram account to the account that owns the machine, refuses anything that is not
 * theirs, refuses a card that has expired, and writes the decision the bridge is polling for.
 *
 * It talks to PostgREST directly (the same service-role key the store uses) rather than
 * through the store, because the tables it touches (device_bridge_*, telegram_links) are
 * not the chat tables and adding them to TelegramStore would widen that interface for one
 * feature.
 *
 * Identity is never taken from the callback payload: a button carries a job id and a
 * yes/no, and nothing else. Who pressed it comes from the Telegram user, and that user is
 * resolved to an account through telegram_links.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface DeviceApprovalOptions {
  url: string;
  serviceRoleKey: string;
  /** Required: a path that falls through to the global fetch is a path whose test verdict
   * depends on the network. */
  fetchImpl: FetchLike;
  now?: () => Date;
}

export interface DeviceCallback {
  jobId: string;
  decision: "approved" | "denied";
}

export interface DecisionResult {
  ok: boolean;
  reply: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "dev:yes:<job id>" / "dev:no:<job id>" — anything else is not ours. */
export function parseDeviceCallback(data: string | null | undefined): DeviceCallback | null {
  if (!data) return null;
  const match = /^dev:(yes|no):([0-9a-f-]{36})$/i.exec(data.trim());
  if (!match || !UUID.test(match[2])) return null;
  return { jobId: match[2], decision: match[1].toLowerCase() === "yes" ? "approved" : "denied" };
}

/**
 * The words a person may type instead of tapping. Deliberately narrow: "تمام" and "ماشي"
 * are ordinary conversation in Egyptian Arabic and must never be read as a yes.
 */
export function readTypedDecision(text: string | null | undefined): "approved" | "denied" | null {
  const value = (text ?? "").trim().toLowerCase();
  if (!value) return null;
  if (/^(موافق|موافقة|موافقه|ايوه|أيوه|ايوة|ok|okay|yes|approve)$/.test(value)) return "approved";
  if (/^(لأ|لا|لأا|مش موافق|no|nope|cancel|الغاء|إلغاء)$/.test(value)) return "denied";
  return null;
}

export function createDeviceApprovals(options: DeviceApprovalOptions) {
  const base = `${options.url.replace(/\/+$/, "")}/rest/v1`;
  const key = options.serviceRoleKey;
  const fetchImpl: FetchLike = options.fetchImpl;
  if (typeof options.fetchImpl !== "function") {
    throw new Error("device-approval needs an injected fetchImpl: this path must never read over the live network");
  }
  const now = options.now ?? (() => new Date());

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  });

  async function get<T>(path: string): Promise<T[]> {
    const response = await fetchImpl(`${base}${path}`, { headers: headers() });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`device approval read failed: ${response.status} ${body.slice(0, 200)}`);
    }
    const parsed = await response.json();
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  }

  async function patch(path: string, body: Record<string, unknown>): Promise<void> {
    const response = await fetchImpl(`${base}${path}`, {
      method: "PATCH",
      headers: headers({ Prefer: "return=minimal" }),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`device approval write failed: ${response.status} ${text.slice(0, 200)}`);
    }
  }

  async function accountFor(telegramUserId: number | string): Promise<string | null> {
    const rows = await get<{ user_id: string }>(
      `/telegram_links?telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}` +
        `&revoked_at=is.null&select=user_id&limit=1`,
    );
    return rows[0]?.user_id ?? null;
  }

  /** The job this person has waiting, if any — what a typed «موافق» answers. */
  async function pendingJobId(telegramUserId: number | string): Promise<string | null> {
    const userId = await accountFor(telegramUserId);
    if (!userId) return null;
    const rows = await get<{ id: string }>(
      `/device_bridge_jobs?user_id=eq.${userId}&status=eq.waiting_approval` +
        `&select=id&order=created_at.desc&limit=1`,
    );
    return rows[0]?.id ?? null;
  }

  async function decide(input: {
    telegramUserId: number | string;
    jobId: string;
    decision: "approved" | "denied";
  }): Promise<DecisionResult> {
    if (!UUID.test(input.jobId)) return { ok: false, reply: "الطلب ده مش موجود." };

    const userId = await accountFor(input.telegramUserId);
    if (!userId) return { ok: false, reply: "مش عارف حسابك. اربط التليجرام الأول من الموقع." };

    const jobs = await get<{
      id: string;
      user_id: string;
      status: string;
      approval_expires_at: string | null;
    }>(`/device_bridge_jobs?id=eq.${input.jobId}&select=id,user_id,status,approval_expires_at&limit=1`);
    const job = jobs[0];
    if (!job) return { ok: false, reply: "الطلب ده مش موجود." };
    if (job.user_id !== userId) return { ok: false, reply: "الطلب ده مش بتاعك." };
    if (job.status !== "waiting_approval") return { ok: false, reply: "الطلب ده اتقرر خلاص." };

    const moment = now();
    if (job.approval_expires_at && new Date(job.approval_expires_at).getTime() < moment.getTime()) {
      await patch(`/device_bridge_jobs?id=eq.${input.jobId}`, {
        decision: "expired",
        decided_at: moment.toISOString(),
        status: "denied",
        finished_at: moment.toISOString(),
        result: {
          status: "expired",
          output: "",
          error: "الموافقة انتهت صلاحيتها",
          finished_at: moment.toISOString(),
        },
      });
      return { ok: false, reply: "الموافقة انتهت صلاحيتها، فمش هيتنفّذ." };
    }

    const patchBody: Record<string, unknown> = {
      decision: input.decision,
      decided_at: moment.toISOString(),
    };
    if (input.decision === "denied") {
      patchBody.status = "denied";
      patchBody.finished_at = moment.toISOString();
      patchBody.result = {
        status: "denied",
        output: "",
        error: "المستخدم رفض التنفيذ",
        finished_at: moment.toISOString(),
      };
    }
    await patch(`/device_bridge_jobs?id=eq.${input.jobId}`, patchBody);

    return {
      ok: true,
      reply: input.decision === "approved"
        ? "تمام، هنفّذ على الجهاز دلوقتي."
        : "خلاص، مش هينفّذ حاجة.",
    };
  }

  return { decide, pendingJobId, parseDeviceCallback, readTypedDecision };
}
