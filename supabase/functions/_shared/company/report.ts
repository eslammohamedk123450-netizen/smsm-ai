/**
 * The 8pm report: today's day book, said out loud.
 *
 * It takes the day book itself - the same object the page renders - and turns
 * it into a message. It does not query anything and it does not summarise a
 * second way: if the report and the page ever disagree, one of them is wrong
 * and he cannot tell which, so there is only one source and this is a view of
 * it, like the page.
 *
 * Two rules it is built to:
 * - A stopped desk says why, in the reviewer's own words. "واحد متوقف" without
 *   the reason is a report he has to go and investigate.
 * - A desk whose start we never saw says no duration, and a day with no work
 *   says so in one line rather than showing empty rows.
 *
 * The status words are the page's words. A test reads the page and compares,
 * so the two cannot drift apart quietly.
 */

import { collapseRepeats, headlineFor } from "./daybook.ts";
import type { DayBook, DayOrder, DeskStatus, OrderStatus } from "./daybook.ts";
import { capLine, spendBlocked } from "./spend.ts";
import type { SpendState } from "./spend.ts";

/** The page's order words. Kept in step with the page by a test. */
export const ORDER_WORDS: Record<OrderStatus, string> = {
  working: "بتشتغل",
  done: "اتسلّم",
  held: "موقوف",
  triage: "مستنية المدير",
  failed: "وقف",
};

/** The page's desk words. Kept in step with the page by a test. */
export const DESK_WORDS: Record<DeskStatus, string> = {
  queued: "مستني",
  running: "شغال",
  done: "خلص",
  held: "متوقف",
  failed: "وقف",
};

/** Telegram refuses a longer message, so the report is built to fit one. */
export const REPORT_LIMIT = 4096;

export type DailyReport = {
  day: string;
  /** The message's first line, so he knows what he is reading before he reads it. */
  title: string;
  /** The page's own headline sentence, character for character. */
  headline: string;
  text: string;
  /** Orders the manager is waiting on him for, each in the manager's words. */
  needsHim: string[];
  /** True when the day was too long for one message and details were dropped. */
  shortened: boolean;
  /** True when the day's spend cap stopped the company, with the line that says so. */
  capped: boolean;
};

function clean(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The first clause of a long delivery, for the message.
 *
 * It cuts at a clause boundary - a full stop, a comma, a colon - and only falls
 * back to a whole word when no clause ends inside the budget. A delivery that
 * ends on «قميص…» reads like the writer stopped mid-sentence; ending on a clause
 * reads like a person chose where to stop.
 */
function firstLine(text: string, limit: number): string {
  const value = clean(text);
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit);
  // A full stop or a comma ends a thought; a colon only announces one, so it is
  // the last resort - an excerpt that ends on «وصف المنتج بالأرقام:» is unfinished.
  for (const marks of [["،", ".", "؛", "؟", "!"], [":"]]) {
    const clause = Math.max(...marks.map((mark) => cut.lastIndexOf(mark)));
    if (clause > limit * 0.4) return cut.slice(0, clause + 1).trim();
  }
  const word = cut.lastIndexOf(" ");
  const kept = (word > limit * 0.6 ? cut.slice(0, word) : cut).trimEnd();
  return `${kept}…`;
}

/** The page's duration words, so a desk reads the same in both places. */
export function durationWord(ms: number | null): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} ثانية`;
  return `${Math.round(ms / 60000)} دقيقة`;
}

/**
 * A desk as one line. A stopped desk leads with the reviewer's words; when the
 * reviewer wrote nothing, the line says that rather than hiding it.
 */
/**
 * The reviewer's sentence without the attribution the desk line already carries.
 * A stored note often starts with "كريم · المبيعات ...", and the line in front of
 * it says the same thing: without this the reader sees the name twice and the
 * sentence stutters.
 */
export function withoutAttribution(note: string, desk: { agentName: string; departmentName: string }): string {
  const value = clean(note);
  const who = `${clean(desk.agentName)} · ${clean(desk.departmentName)}`;
  for (const prefix of [`${who}: `, `${who} — `, `${who} `, who]) {
    if (value.startsWith(prefix)) return value.slice(prefix.length).trim();
  }
  return value;
}

export function deskLine(desk: DayBook["orders"][number]["desks"][number], withWork: boolean): string {
  const who = `${clean(desk.agentName)} · ${clean(desk.departmentName)}`;
  const word = DESK_WORDS[desk.status] ?? DESK_WORDS.queued;
  // A failed desk gets no clock. The number is real, but on a desk that returned
  // nothing it reads as work that took a second, which is the wrong impression.
  const duration = desk.status === "failed" ? "" : durationWord(desk.durationMs);
  const head = duration ? `${word} (${duration})` : word;
  if (desk.status === "held" || desk.status === "failed") {
    const reason = withoutAttribution(clean(desk.reviewNote), desk);
    if (!reason) return `${who}: ${head} — مفيش سبب متسجل عند المراجع`;
    // A finding is the reviewer saying what to fix, so his sentence is the
    // whole line. A verdict with no finding behind it only says "no", and a
    // line that only says "no" sends him to investigate: it says what would
    // unblock it instead, which in that case is asking the reviewer.
    const named = (desk.reviewCodes ?? []).length > 0;
    return named
      ? `${who}: ${head} — المراجع: ${reason}`
      : `${who}: ${head} — المراجع: ${reason} (ومحددش المطلوب، فمحتاج تسأله إيه الناقص)`;
  }
  const work = withWork ? firstLine(desk.did, 140) : "";
  return work ? `${who}: ${head} — ${work}` : `${who}: ${head}`;
}

/**
 * An order he still has to answer: the manager took it and nothing ran, or a
 * question is standing on an order that never reached a desk. An order that did
 * reach a desk shows its question inside its own block instead, so the same
 * order is never printed twice.
 */
function needsDecision(order: DayOrder): boolean {
  if (order.status === "triage") return true;
  return Boolean(order.openQuestion) && order.desks.length === 0;
}

/** What he has to answer, in the manager's own words, with the count when it was asked more than once. */
function decisionLine(order: DayOrder): string {
  const said = clean(order.openQuestion ?? "") || clean(order.managerNote);
  const times = order.askedLine ? ` (${clean(order.askedLine)})` : "";
  return `${clean(order.objective)} — ${said}${times}`;
}

function orderBlock(order: DayBook["orders"][number], withWork: boolean): string {
  const head = `${order.time} · ${clean(order.objective)} · ${ORDER_WORDS[order.status] ?? ORDER_WORDS.failed}`;
  // The manager's line explains why this desk got the order. Showing the work
  // without it is the same shape as a sheet that holds a fact and no place for it.
  const note = clean(order.managerNote) ? [`  ${clean(order.managerNote)}`] : [];
  const desks = order.desks.map((desk) => `  ${deskLine(desk, withWork)}`);
  // A failed order ends with the one thing he can do about it. Saying only that
  // it stopped leaves him to work out what happens next.
  const next = order.status === "failed" ? ["  ← محتاج تبعت الأمر ده تاني."] : [];
  // A question on an order that has desks of its own belongs here, in its own
  // block, once. The summary below carries only the orders with nothing else to
  // show, so nothing is said twice.
  const own = order.desks.length && order.openQuestion ? [`  ← محتاج ردك: ${clean(order.openQuestion)}`] : [];
  return [head, ...note, ...desks, ...own, ...next].join("\n");
}

function capNote(spend?: SpendState): string | null {
  if (!spend) return null;
  return spendBlocked(spend) ? capLine(spend) : null;
}

function compose(day: DayBook, withWork: boolean, spend?: SpendState): string {
  const lines: string[] = [`تقرير الشركة · ${day.day}`, day.headline];
  if (day.orders.length) lines.push("", ...day.orders.map((order) => orderBlock(order, withWork)).join("\n\n").split("\n"));
  else lines.push("", "مفيش أمر دخل الشركة النهاردة، ومفيش قسم اشتغل.");
  if (day.idleDesks.length) {
    lines.push("", `أقسام مفيش لها شغل النهاردة: ${day.idleDesks.map((desk) => desk.name).join("، ")}.`);
  }
  const waiting = day.orders.filter(needsDecision);
  if (waiting.length) {
    lines.push("", "محتاج قرارك:");
    for (const order of waiting) lines.push(`- ${decisionLine(order)}`);
  }
  const capped = capNote(spend);
  if (capped) lines.push("", capped);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The day as the report prints it: one line per question, however many times it
 * was asked. Counts and the headline are recomputed from the folded orders, so a
 * folded day still says the same thing in the first line as the page does.
 */
function foldRepeats(day: DayBook): DayBook {
  const orders = collapseRepeats(day.orders);
  if (orders.length === day.orders.length) return day;
  const counts = {
    orders: orders.length,
    done: orders.filter((order) => order.status === "done").length,
    held: orders.filter((order) => order.status === "held").length,
    running: orders.filter((order) => order.status === "working").length,
    waiting: orders.filter((order) => order.status === "triage").length,
  };
  return { ...day, orders, counts, headline: headlineFor(counts) };
}

/**
 * The report for one day, built only from the day book.
 *
 * When the day is too long for one message it drops the work excerpts first,
 * then the desks of the orders it can fit, and says so - it never drops a
 * reviewer's reason, because that is the part he has to act on.
 */
export function buildDailyReport(input: DayBook, options: { spend?: SpendState } = {}): DailyReport {
  // The same question asked seven times is one line with a count, and that is a
  // property of the report rather than of the caller: a day handed in unfolded
  // still produces one line, so the fold cannot exist in the code and be missing
  // from the path that actually sends.
  const day = foldRepeats(input);
  const title = `تقرير الشركة · ${day.day}`;
  const capped = !!capNote(options.spend);
  const needsHim = day.orders.filter(needsDecision).map((order) => decisionLine(order));

  const full = compose(day, true, options.spend);
  if (full.length <= REPORT_LIMIT) {
    return { day: day.day, title, headline: day.headline, text: full, needsHim, shortened: false, capped };
  }

  const compact = compose(day, false, options.spend);
  if (compact.length <= REPORT_LIMIT) {
    return { day: day.day, title, headline: day.headline, text: compact, needsHim, shortened: true, capped };
  }

  // Still too long: keep the headline, the stopped desks and the decision he
  // owes, and name how many orders did not fit rather than cutting silently.
  const kept: string[] = [`تقرير الشركة · ${day.day}`, day.headline, ""];
  const dropped: string[] = [];
  for (const order of day.orders) {
    const stopped = order.desks.filter((desk) => desk.status === "held" || desk.status === "failed");
    const block = orderBlock(order, false);
    const stoppedOnly = stopped.length
      ? [`${order.time} · ${clean(order.objective)} · ${ORDER_WORDS[order.status] ?? ORDER_WORDS.failed}`,
        ...stopped.map((desk) => `  ${deskLine(desk, false)}`)].join("\n")
      : "";
    const candidate = stopped.length ? stoppedOnly : block;
    if (kept.join("\n").length + candidate.length + 2 < REPORT_LIMIT - 400) kept.push("", candidate);
    else dropped.push(clean(order.objective));
  }
  if (dropped.length) {
    kept.push("", `مفيش مكان في الرسالة لـ ${dropped.length} أمر، التفاصيل كلها على الصفحة: ${dropped.slice(0, 3).join("، ")}${dropped.length > 3 ? "…" : ""}.`);
  }
  const waiting = day.orders.filter(needsDecision);
  if (waiting.length) {
    kept.push("", "محتاج قرارك:");
    for (const order of waiting) kept.push(`- ${decisionLine(order)}`);
  }
  const cappedNote = capNote(options.spend);
  if (cappedNote) kept.push("", cappedNote);
  const text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { day: day.day, title, headline: day.headline, text, needsHim, shortened: true, capped };
}
