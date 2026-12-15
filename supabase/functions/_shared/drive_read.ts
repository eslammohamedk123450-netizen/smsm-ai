// Reading his drive from inside a turn.
//
// The same boundary as gmail.read and calendar.read: a read inside his account, nothing leaves it,
// and no write. It matters most here, because "I found nothing in your drive" is the sentence a bad
// read produces, and it is indistinguishable to him from a true empty result.
//
// Drive is the third connector on the loop, after gmail and calendar. The multiple-account refusal
// is built in from this commit rather than added later, for the same reason as the other two: a silent
// first-row pick is how an answer about the wrong account happens.

import { assertNoCommittingTool, type LoopTool, type LoopToolResult } from "./direct_loop.ts";

/** What the read came back with, including every way it can legitimately have nothing. */
export type DriveReadOutcome =
  | { ok: true; toolSlug: string; result: unknown; observed: number }
  | { ok: false; unavailable: DriveUnavailable };

export type DriveUnavailable =
  | "not_connected"
  | "account_not_active"
  | "no_read_tool"
  | "unreadable"
  | "more_than_one_account";

/**
 * One sentence per way of not reading, because they are different facts.
 *
 * "Nothing is connected" and "connected but not working right now" must never collapse into each
 * other: the second one must not send him to connect a calendar he already has, and neither may claim
 * he has no events when the truth is that the answer could not be read.
 */
export const DRIVE_UNAVAILABLE: Record<DriveUnavailable, string> = {
  not_connected: "مفيش حساب درايف مربوط بالحساب ده، فمش قادرة أشوف ملفاتك.",
  account_not_active: "حساب الدرايف مربوط بس مش شغال دلوقتي، فمش قادرة أقرا منه.",
  no_read_tool: "الحساب مربوط بس مفيش أداة قراءة متاحة دلوقتي.",
  unreadable: "حاولت أقرا من الدرايف والرد مش مفهوم، فمش هخمّن.",
  more_than_one_account: "فيه أكتر من حساب درايف مربوط، ومش هخمّن أنهي واحد تقصد. قولي أنهي حساب أقرا منه.",
};

export interface DriveReadDeps {
  read: (input: { userId: string; query: string; limit: number }) => Promise<DriveReadOutcome>;
}

export function driveReadTool(deps: DriveReadDeps): LoopTool {
  const tool: LoopTool = {
    name: "drive.read",
    line:
      "بتقرا ملفاته من جوجل درايف (قراءة بس، مفيش تعديل ولا حذف). arguments: query (مطلوب، بتدوري على إيه بالعربي)، limit اختياري.",
    kind: "read",
    args: ["query"],
    async run(args, ctx): Promise<LoopToolResult> {
      const query = String(args.query ?? "").trim();
      if (!query) return { ok: false, code: "empty_query", sentence: "مفيش حاجة أدور عليها في الملفات" };
      if (!ctx.userId) return { ok: false, code: "no_account", sentence: "مش عارفة أقرا ملفات مين" };
      const asked = Number(args.limit);
      const limit = Number.isFinite(asked) && asked > 0 ? Math.min(Math.round(asked), 20) : 10;

      const outcome = await deps.read({ userId: ctx.userId, query, limit }).catch((): DriveReadOutcome => ({
        ok: false,
        unavailable: "unreadable",
      }));
      if (!outcome.ok) {
        return {
          ok: false,
          code: outcome.unavailable,
          sentence: DRIVE_UNAVAILABLE[outcome.unavailable],
          // The distinction lives in the row as well as in the sentence, so the next person reading
          // the step does not have to infer which of the five it was.
          detail: `drive unavailable: ${outcome.unavailable}`,
          fields: { unavailable: outcome.unavailable },
        };
      }
      return {
        ok: true,
        data: { query, observed: outcome.observed, tool_slug: outcome.toolSlug, result: outcome.result },
        fields: { query, observed: outcome.observed, tool_slug: outcome.toolSlug },
        sentence:
          outcome.observed === 0
            ? "الدرايف اتقرا ومفيش ملفات مطابقة."
            : `الدرايف اتقرا، وفي ${outcome.observed} ملف مطابق.`,
      };
    },
  };
  assertNoCommittingTool([tool]);
  return tool;
}
