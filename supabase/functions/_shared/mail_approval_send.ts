// Sends a draft that a person already approved, and nothing else.
//
// This runs after a tap, not inside a model turn: the approval is the claim on the row, and the
// draft id comes from that row. It never accepts text to send - only a draft that already exists in
// the person's Gmail - so the thing approved is a thing they can also open in Gmail.

import { composioRequest, hasExplicitComposioExecutionSuccess, isComposioAccountActive, listComposioAccounts } from "./composio.ts";

export type SendApprovedDraft =
  | { ok: true; messageId: string | null }
  | { ok: false; reason: string };

export async function sendApprovedDraft(apiKey: string, userId: string, draftId: string): Promise<SendApprovedDraft> {
  const draft = String(draftId ?? "").trim();
  if (!draft) return { ok: false, reason: "no draft to send" };
  try {
    const accounts = (await listComposioAccounts(apiKey, userId, "gmail")).filter((account) => isComposioAccountActive(account));
    if (accounts.length === 0) return { ok: false, reason: "gmail_not_connected" };
    if (accounts.length > 1) return { ok: false, reason: "more_than_one_gmail_account" };
    const accountId = typeof accounts[0].id === "string" ? accounts[0].id : undefined;
    const res = await composioRequest(apiKey, "/v3.1/tools/execute/GMAIL_SEND_DRAFT", {
      method: "POST",
      body: JSON.stringify({
        user_id: userId,
        ...(accountId ? { connected_account_id: accountId } : {}),
        arguments: { draft_id: draft },
      }),
    });
    if (!hasExplicitComposioExecutionSuccess(res)) return { ok: false, reason: "gmail_did_not_confirm_send" };
    const data = (res.data ?? {}) as Record<string, unknown>;
    const id = typeof data.messageId === "string" ? data.messageId : typeof data.message_id === "string" ? data.message_id : null;
    return { ok: true, messageId: id };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message.slice(0, 120) : "send_failed" };
  }
}
