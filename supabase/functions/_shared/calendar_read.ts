// Reading his calendar from inside a turn.
//
// The same boundary as gmail.read: a read inside his account, nothing leaves it, and no write. The
// reason it exists at all is the sentence it replaces - "I cannot see your calendar" was an assertion
// about an account nobody had asked the vendor about, and an answer built on it is wrong in a way he
// cannot see.
//
// Calendar read is the second connector on the loop, after gmail. The multiple-account refusal is
// built in from this commit rather than added later: two live calendars and a silent first-row pick is
// how an answer about the wrong account happens, and the list is ordered by when each was touched.

import { assertNoCommittingTool, type LoopTool, type LoopToolResult } from "./direct_loop.ts";

/** What the read came back with, including every way it can legitimately have nothing. */
export type CalendarReadOutcome =
  | { ok: true; toolSlug: string; result: unknown; observed: number }
  | { ok: false; unavailable: CalendarUnavailable };

export type CalendarUnavailable =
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
export const CALENDAR_UNAVAILABLE: Record<CalendarUnavailable, string> = {
  not_connected: "مفيش حساب تقويم مربوط بالحساب ده، فمش قادرة أشوف مواعيدك.",
  account_not_active: "حساب التقويم مربوط بس مش شغال دلوقتي، فمش قادرة أقرا منه.",
  no_read_tool: "الحساب مربوط بس مفيش أداة قراءة متاحة دلوقتي.",
  unreadable: "حاولت أقرا من التقويم والرد مش مفهوم، فمش هخمّن.",
  more_than_one_account: "فيه أكتر من حساب تقويم مربوط، ومش هخمّن أنهي واحد تقصد. قولي أنهي حساب أقرا منه.",
};

export interface CalendarReadDeps {
  read: (input: { userId: string; query: string; limit: number }) => Promise<CalendarReadOutcome>;
}

export function calendarReadTool(deps: CalendarReadDeps): LoopTool {
  const tool: LoopTool = {
    name: "calendar.read",
    line:
      "بتقرا مواعيده من تقويمه (قراءة بس، مفيش إنشاء ولا تعديل). arguments: query (مطلوب، بتدوري على إيه بالعربي)، limit اختياري.",
    kind: "read",
    args: ["query"],
    async run(args, ctx): Promise<LoopToolResult> {
      const query = String(args.query ?? "").trim();
      if (!query) return { ok: false, code: "empty_query", sentence: "مفيش حاجة أدور عليها في التقويم" };
      if (!ctx.userId) return { ok: false, code: "no_account", sentence: "مش عارفة أقرا تقويم مين" };
      const asked = Number(args.limit);
      const limit = Number.isFinite(asked) && asked > 0 ? Math.min(Math.round(asked), 20) : 10;

      const outcome = await deps.read({ userId: ctx.userId, query, limit }).catch((): CalendarReadOutcome => ({
        ok: false,
        unavailable: "unreadable",
      }));
      if (!outcome.ok) {
        return {
          ok: false,
          code: outcome.unavailable,
          sentence: CALENDAR_UNAVAILABLE[outcome.unavailable],
          // The distinction lives in the row as well as in the sentence, so the next person reading
          // the step does not have to infer which of the five it was.
          detail: `calendar unavailable: ${outcome.unavailable}`,
          fields: { unavailable: outcome.unavailable },
        };
      }
      return {
        ok: true,
        data: { query, observed: outcome.observed, tool_slug: outcome.toolSlug, result: outcome.result },
        fields: { query, observed: outcome.observed, tool_slug: outcome.toolSlug },
        sentence:
          outcome.observed === 0
            ? "التقويم اتقرا ومفيش مواعيد مطابقة."
            : `التقويم اتقرا، وفي ${outcome.observed} موعد مطابق.`,
      };
    },
  };
  assertNoCommittingTool([tool]);
  return tool;
}
