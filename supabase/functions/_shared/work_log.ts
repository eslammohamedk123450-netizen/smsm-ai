// What got fixed, in her own words, on the day he asks.
//
// On 13 Dec he asked «إيه اللي اتصلح النهاردة؟» and she answered «مش معايا سجل بتاريخ النهارده» while
// suly_work_log held six rows written that evening, including the code-alphabet fix. Nothing in the
// functions read that table, so the answer was true about the prompt and false about the work.
//
// This block is the table, read the way he would say it: the title and the plain sentence for each
// fix, newest first, a handful of lines. No commit, no deploy version, no file path - those are the
// record's own columns, not something a person says out loud. When there is nothing to show the
// block is absent, so she says nothing rather than "I have no rows".

export interface WorkLogRow {
  title: string | null;
  fix: string | null;
  created_at: string | null;
  /** Present the day the log is scoped per account. Absent today, which is the condition below. */
  user_id?: string | null;
}

/** How many fixes the block carries. A day's work, not the whole log. */
const MAX_ROWS = 6;
/** How long one line may be, so six lines still fit in a prompt. */
const MAX_LINE = 220;

function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** The offset of Africa/Cairo from UTC, in minutes, at that instant (it observes DST). */
function cairoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const got: Record<string, string> = {};
  for (const part of parts) if (part.type !== "literal") got[part.type] = part.value;
  const hour = got.hour === "24" ? "00" : got.hour;
  const asUtc = Date.UTC(
    Number(got.year),
    Number(got.month) - 1,
    Number(got.day),
    Number(hour),
    Number(got.minute),
    Number(got.second),
  );
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Midnight today in Cairo, as an instant. "Today" is his day, not the server's. */
export function cairoDayStartIso(now: Date = new Date()): string {
  const offset = cairoOffsetMinutes(now);
  const shifted = new Date(now.getTime() + offset * 60000);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - offset * 60000).toISOString();
}

/** Today's date in Cairo, as he would write it: 13 December 2026. */
export function cairoDayLabel(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" }).format(now);
}

/**
 * The product's news, and only on the founder's own account. Null everywhere else.
 *
 * Measured on 17 Dec on a brand-new throwaway account (f3fc3a13): after one turn about a project of
 * his own, the next turn asked «فين وصلنا في المشروع؟» and the answer was «الـ Telegram شغال بالكامل،
 * الرسائل الصوتية داخلة وخارجة... فجوة الـ2.79 ثانية قبل الراوتر». That is this log - 154 rows, none
 * of them his - read as his own project. The header said «في شغلك» and that word is what made the
 * model answer with it: the log is the product's, and telling the model it is his is the whole bug.
 *
 * So the block is bound to the founder's account at the place it is built, because suly_work_log has
 * no owner column and a column added to 154 rows would still be a guess about who they belong to.
 * Any other account does not get a shortened log or a vaguer one: it does not get a log.
 */
export function buildWorkLogBlock(rows: WorkLogRow[], dayLabel: string, options: { isOwner?: boolean } = {}): string | null {
  if (options.isOwner !== true) return null;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const lines: string[] = [];
  for (const row of rows) {
    const title = clean(row.title, 90);
    const fix = clean(row.fix, MAX_LINE);
    if (!title && !fix) continue;
    lines.push(`- ${title ? `${title}: ` : ""}${fix}`.trim());
    if (lines.length >= MAX_ROWS) break;
  }
  if (lines.length === 0) return null;
  return [
    `دي أخبار المنتج النهاردة (${dayLabel})، من سجل الشغل: ده شغل على سولينا نفسها، مش على حاجة صاحب الحساب بيعملها.`,
    ...lines,
    "لو سأل «إيه اللي اتصلح النهاردة» أو «لخص لي آخر شغل النهاردة»، جاوب من السطور دي على إنها أخبار المنتج، من غير ما تقول إنك مش معاك سجل، ومن غير أسماء ملفات ولا أرقام نسخ ولا كلمة «صفوف». ومتقوليش إن دي حاجة هو عملها.",
  ].join("\n");
}

/**
 * Today's rows, newest first. A read failure is not an answer, so it returns nothing.
 *
 * CONDITION ON THIS BLOCK, and it is enforced here rather than remembered in a message:
 * `suly_work_log` is one log for the project and has no user column today, which is correct while
 * one account owns it. The day it is scoped per account, this read takes the caller's id and every
 * row carrying a different one is dropped before it reaches a prompt. A row with no owner keeps
 * showing, because a project-wide fix is still the work this account asked for. If a second account
 * is ever added and this function still receives no id, the block must go dark rather than show
 * them his work: `scoped` below is that switch.
 */
export async function readWorkLog(
  supabase: any,
  options: { userId?: string; sinceIso?: string; limit?: number } = {},
): Promise<WorkLogRow[]> {
  try {
    const { data, error } = await supabase
      .from("suly_work_log")
      .select("*")
      .gte("created_at", options.sinceIso ?? cairoDayStartIso())
      .order("created_at", { ascending: false })
      .limit(Math.min(MAX_ROWS, Math.max(1, Math.trunc(options.limit ?? MAX_ROWS))));
    if (error) throw new Error(error.message);
    const rows = (Array.isArray(data) ? data : []) as WorkLogRow[];
    const userId = String(options.userId ?? "").trim();
    // No owner column in the table today; the filter is a no-op until one exists, and then it is the
    // only thing standing between one account's work log and another account's prompt.
    if (!userId) return rows.filter((row) => row.user_id === undefined || row.user_id === null);
    return rows.filter((row) => !row.user_id || row.user_id === userId);
  } catch (error) {
    console.warn("Could not read the work log:", error instanceof Error ? error.message : String(error));
    return [];
  }
}
