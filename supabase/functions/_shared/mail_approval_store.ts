// The row behind a mail card: created when the card is posted, claimed once when it is tapped.
//
// The claim is a single UPDATE in Postgres (`mail_send_claim`), so two taps that arrive together
// cannot both win: the second one finds no row in 'pending' and sends nothing. Nothing in this
// module sends mail; it only decides whether a send is allowed to happen and records what happened.

export interface MailApprovalInput {
  userId: string;
  requestId: string;
  /** The person's own words for this send. The card approves those words, nothing wider. */
  userOperation: string;
  kind: "reply" | "new";
  draftId: string;
  threadId?: string;
  to: string[];
  subject: string;
  body: string;
  telegramMessageId?: number | null;
  /** The chat the card was posted in. A tap from any other chat cannot answer this card. */
  telegramChatId?: number | null;
  ttlMinutes?: number;
}

export interface MailClaim {
  claimed: boolean;
  draftId?: string;
  threadId?: string | null;
  kind?: "reply" | "new";
  subject?: string;
  bodyLength?: number;
}

type Client = { from: (table: string) => any; rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };

const fail = (error: { message?: string } | null | undefined): string => String(error?.message ?? "mail_approval_store_failed").slice(0, 200);

/** Records the card that was posted. Returns the id the buttons carry. */
export async function createMailApproval(supabase: Client, input: MailApprovalInput): Promise<{ id: string } | { error: string }> {
  const ttl = Number.isFinite(input.ttlMinutes) && (input.ttlMinutes as number) > 0 ? (input.ttlMinutes as number) : 30;
  const { data, error } = await supabase.from("mail_send_approvals").insert({
    user_id: input.userId,
    request_id: input.requestId,
    user_operation: input.userOperation,
    kind: input.kind,
    draft_id: input.draftId,
    thread_id: input.threadId ?? null,
    to_addresses: input.to,
    subject: input.subject,
    body: input.body,
    body_length: input.body.length,
    telegram_message_id: input.telegramMessageId ?? null,
    telegram_chat_id: input.telegramChatId ?? null,
    expires_at: new Date(Date.now() + ttl * 60_000).toISOString(),
  }).select("id").single();
  if (error) return { error: fail(error) };
  const id = String((data as { id?: string } | null)?.id ?? "");
  return id ? { id } : { error: "mail_approval_store_failed" };
}

/** One tap, one claim. `claimed: false` means nothing may be sent by this tap. */
export async function claimMailApproval(supabase: Client, id: string, userId: string, decision: "approved" | "denied", chatId?: number | string | null): Promise<MailClaim> {
  const numericChat = chatId === undefined || chatId === null || chatId === "" ? null : Number(chatId);
  const { data, error } = await supabase.rpc("mail_send_claim", { p_id: id, p_user_id: userId, p_decision: decision, p_chat_id: Number.isFinite(numericChat as number) ? numericChat : null });
  if (error) return { claimed: false };
  const row = (data ?? {}) as Record<string, unknown>;
  if (row.claimed !== true) return { claimed: false };
  return {
    claimed: true,
    draftId: typeof row.draft_id === "string" ? row.draft_id : undefined,
    threadId: typeof row.thread_id === "string" ? row.thread_id : null,
    kind: row.kind === "reply" ? "reply" : "new",
    subject: typeof row.subject === "string" ? row.subject : "",
    bodyLength: typeof row.body_length === "number" ? row.body_length : 0,
  };
}

/** Records what the send did. A card that was tapped is never left silent. */
export async function finishMailApproval(
  supabase: Client,
  id: string,
  userId: string,
  status: "sent" | "failed",
  messageId?: string | null,
  reason?: string | null,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("mail_send_finish", {
    p_id: id,
    p_user_id: userId,
    p_status: status,
    p_message_id: messageId ?? null,
    p_reason: reason ? String(reason).slice(0, 300) : null,
  });
  return !error && data === true;
}
