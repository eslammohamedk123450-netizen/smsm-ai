// The Composio call for one Gmail tool, typed arguments, one connected account.
import {
  composioRequest,
  hasExplicitComposioExecutionSuccess,
  isComposioAccountActive,
  listComposioAccounts,
  readComposioApiKey,
} from "../../../_shared/composio.ts";
import type { GmailContext } from "./types.ts";

type Execute = GmailContext["execute"];

/** Runs `slug` for `userId` on their single active Gmail account. No account, or more than one,
 *  means no call: guessing which mailbox to touch is worse than asking. */
export function composioGmailExecutor(apiKey: string): Execute {
  return async (userId, slug, args) => {
    try {
      const all = await listComposioAccounts(apiKey, userId, "gmail");
      const accounts = all.filter((a) => isComposioAccountActive(a));
      // No account at all is a missing mailbox. A mailbox that is there but not ACTIVE this second
      // (a token refresh in flight) is a different sentence: it must not hand him a connect link for
      // the account he already linked.
      if (accounts.length === 0) return { ok: false, error: all.length === 0 ? "gmail_not_connected" : "gmail_account_not_active" };
      if (accounts.length > 1) return { ok: false, error: "more_than_one_gmail_account" };
      const accountId = typeof accounts[0].id === "string" ? accounts[0].id : undefined;
      const res = await composioRequest(apiKey, `/v3.1/tools/execute/${encodeURIComponent(slug)}`, {
        method: "POST",
        body: JSON.stringify({
          user_id: userId,
          ...(accountId ? { connected_account_id: accountId } : {}),
          // arguments, never text: the vendor's execute endpoint takes one or the other and
          // refuses both. toolkit_versions is not a field of this endpoint at all.
          arguments: args,
        }),
      });
      if (!hasExplicitComposioExecutionSuccess(res)) return { ok: false, error: "tool_did_not_confirm_success" };
      // The account travels back with the answer: a read row that cannot say which mailbox it
      // read is a row that cannot prove anything, and on 13 Dec two of them could not.
      return { ok: true, data: res.data, accountId };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message.slice(0, 120) : "tool_failed" };
    }
  };
}

export async function gmailExecutorFor(supabase: { rpc: Function }): Promise<Execute> {
  return composioGmailExecutor(await readComposioApiKey(supabase));
}
