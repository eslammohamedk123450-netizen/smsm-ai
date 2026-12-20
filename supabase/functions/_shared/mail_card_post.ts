// Posts the mail card for a draft that already exists, and records the row the buttons answer.
//
// The card is posted from the turn that drafted the message, so the person sees it where they are
// talking. Nothing is sent here: the buttons carry an approval id, and only a tap claims it.

import { buildMailCards, mailApprovalKeyboard } from "./mail_approval.ts";
import { createMailApproval } from "./mail_approval_store.ts";

type Client = { from: (table: string) => any; rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };

export interface PostMailCardInput {
  supabase: Client;
  userId: string;
  requestId: string;
  userOperation: string;
  kind: "reply" | "new";
  draftId: string;
  threadId?: string | null;
  to: Array<{ address: string; name?: string }>;
  cc?: Array<{ address: string; name?: string }>;
  subject: string;
  body: string;
  thread?: { subject: string; lastFrom?: string; lastAt?: string };
  botToken?: string;
  /** Required: a card that falls through to the global fetch posts over the live network. */
  fetchImpl: typeof fetch;
}

export interface PostMailCardResult {
  posted: boolean;
  approvalId?: string;
  cards?: number;
  reason?: string;
}

/** The chat this account talks to the bot in, or null when the account has no linked chat. */
async function chatIdFor(supabase: Client, userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("telegram_user_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .limit(1);
  if (error) return null;
  const rows = Array.isArray(data) ? data : [];
  const id = (rows[0] as { telegram_user_id?: number | string } | undefined)?.telegram_user_id;
  return id === undefined || id === null ? null : String(id);
}

export async function postMailCard(input: PostMailCardInput): Promise<PostMailCardResult> {
  const chatId = await chatIdFor(input.supabase, input.userId);
  if (!chatId) return { posted: false, reason: "no_chat_for_account" };

  const created = await createMailApproval(input.supabase, {
    userId: input.userId,
    requestId: input.requestId,
    userOperation: input.userOperation,
    kind: input.kind,
    draftId: input.draftId,
    threadId: input.threadId ?? undefined,
    to: input.to.map((p) => p.address),
    subject: input.subject,
    body: input.body,
    telegramChatId: Number(chatId),
  });
  if (!("id" in created)) return { posted: false, reason: created.error };

  // A row that no card ever asked about is a row nobody can tap, so it is removed rather than left
  // to expire: the only pending approvals in this table are the ones a person can actually see.
  const abandon = async (reason: string): Promise<PostMailCardResult> => {
    try {
      await input.supabase.from("mail_send_approvals").delete().eq("id", created.id);
    } catch {
      // the row expires on its own; the card was never posted, so nothing can be approved by it
    }
    return { posted: false, reason };
  };

  // The bot token is a project secret, so it is read from the environment when the caller does not
  // pass one. A card that cannot be posted is not an approval, so nothing is left pending.
  const env = (globalThis as { Deno?: { env?: { get: (key: string) => string | undefined } } }).Deno?.env;
  const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const token = input.botToken ?? env?.get("TELEGRAM_BOT_TOKEN") ?? processEnv?.TELEGRAM_BOT_TOKEN ?? "";
  if (!token) return await abandon("no_bot_token");
  const doFetch = input.fetchImpl;
  if (typeof doFetch !== "function") {
    throw new Error("postMailCard needs an injected fetchImpl: a card must never go over the live network");
  }

  const cards = buildMailCards({
    approvalId: created.id,
    kind: input.kind,
    to: input.to,
    cc: input.cc,
    subject: input.subject,
    body: input.body,
    thread: input.thread,
  });

  for (const card of cards) {
    const body: Record<string, unknown> = { chat_id: chatId, text: card.text, disable_web_page_preview: true };
    if (card.asksApproval) body.reply_markup = mailApprovalKeyboard(created.id);
    const response = await doFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) return await abandon(`telegram_${response.status}`);
  }

  return { posted: true, approvalId: created.id, cards: cards.length };
}
