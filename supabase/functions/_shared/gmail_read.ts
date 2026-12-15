// Reading his mailbox from inside a turn.
//
// A read inside his account, nothing leaves it: the same boundary reasoning as web.search, and the
// reason the send half is not here. Sending as him needs his approval of the recipient and the words,
// which a loop step cannot carry — `mail.send` is one of the actions assertNoCommittingTool refuses by
// name. Reading is the half that makes the rest honest: with it, «الحساب مش مربوط» becomes something
// she checked instead of something she asserted, which is what she did on 15 Dec about a mailbox
// nobody had asked the vendor about.

import { assertNoCommittingTool, type LoopTool, type LoopToolResult } from "./direct_loop.ts";

/** What the read came back with, including the three ways it can legitimately have nothing. */
export type GmailReadOutcome =
  | { ok: true; toolSlug: string; result: unknown; observed: number }
  | { ok: false; unavailable: GmailUnavailable };

export type GmailUnavailable = "not_connected" | "account_not_active" | "no_read_tool" | "unreadable" | "more_than_one_account";

export interface GmailReadDeps {
  read: (input: { userId: string; query: string; limit: number }) => Promise<GmailReadOutcome>;
}

/**
 * One sentence per way of not reading.
 *
 * They are different facts and must not collapse into one: no account at all is "nothing is
 * connected", an account that exists but is not ACTIVE right now is "it is connected and not working",
 * and a response we could not read is "I do not know". The turn before this one said the first while
 * the truth was unknown.
 */
export const GMAIL_UNAVAILABLE: Record<GmailUnavailable, string> = {
  not_connected: "مفيش حساب جيميل مربوط بالحساب ده، فمش قادرة أقرا بريدك.",
  account_not_active: "حساب الجيميل مربوط بس مش شغال دلوقتي، فمش قادرة أقرا منه.",
  no_read_tool: "الحساب مربوط بس مفيش أداة قراءة متاحة دلوقتي.",
  unreadable: "حاولت أقرا من الحساب والرد مش مفهوم، فمش هخمّن.",
  more_than_one_account: "فيه أكتر من حساب جيميل مربوط، ومش هخمّن أنهي واحد تقصد. قولي أنهي حساب أقرا منه.",
};

export function gmailReadTool(deps: GmailReadDeps): LoopTool {
  const tool: LoopTool = {
    name: "gmail.read",
    line:
      "بتقرا من بريده على جيميل (قراءة بس، مفيش إرسال). arguments: query (مطلوب، بتدوري على إيه بالعربي)، limit اختياري.",
    kind: "read",
    args: ["query"],
    async run(args, ctx): Promise<LoopToolResult> {
      const query = String(args.query ?? "").trim();
      if (!query) return { ok: false, code: "empty_query", sentence: "مفيش حاجة أدور عليها في البريد" };
      if (!ctx.userId) return { ok: false, code: "no_account", sentence: "مش عارفة أقرا بريد مين" };
      const asked = Number(args.limit);
      const limit = Number.isFinite(asked) && asked > 0 ? Math.min(Math.round(asked), 20) : 10;

      const outcome = await deps.read({ userId: ctx.userId, query, limit }).catch((): GmailReadOutcome => ({
        ok: false,
        unavailable: "unreadable",
      }));
      if (!outcome.ok) {
        return {
          ok: false,
          code: outcome.unavailable,
          sentence: GMAIL_UNAVAILABLE[outcome.unavailable],
          // The distinction lives in the row as well as in the sentence: "not connected" and
          // "connected but not working" must not read the same to the next person either.
          detail: `gmail unavailable: ${outcome.unavailable}`,
          fields: { unavailable: outcome.unavailable },
        };
      }
      return {
        ok: true,
        data: { query, observed: outcome.observed, tool_slug: outcome.toolSlug, result: outcome.result },
        // The count and the tool that answered, in full: an excerpt cut at 200 characters would lose
        // them, and "how many did it actually look at" is the question a read has to answer.
        fields: { query, observed: outcome.observed, tool_slug: outcome.toolSlug },
        sentence:
          outcome.observed === 0
            ? "البريد اتقرا ومفيش رسايل مطابقة."
            : `البريد اتقرا، وفي ${outcome.observed} رسالة مطابقة.`,
      };
    },
  };
  assertNoCommittingTool([tool]);
  return tool;
}
