/**
 * The manager's conversation, inside the order.
 *
 * He asked for this in his own words: the manager talks to him, discusses the
 * order with him, and lets him change the details before anything is spent. So
 * the thread is not a chat beside the company - it lives on the order itself,
 * and the order does not move until he and the manager have settled it.
 *
 * Three rules, and they are the whole of this file:
 *
 * 1. The manager talks first. When an order is too thin to brief a desk, or it
 *    fits no department, nothing runs. He asks, on the order, for the one thing
 *    he is missing.
 * 2. Nothing goes out until the person says «ابعت كده». His notes are collected
 *    while they talk; the words that release the order are his, not the
 *    manager's inference from a long message.
 * 3. A held order resumes, it does not restart. The revision counter says how
 *    many times the order has gone out, and the previous work and the
 *    reviewer's sentence stay in the thread, so answering late costs him
 *    nothing that was already done.
 *
 * What the manager says here is templated, not a model turn: the handler owns no
 * prompt and no model call, and a manager who could invent a question would be a
 * second billing path. The sentences name exactly what is missing, which is what
 * makes them useful; the cost is that he cannot ask something unexpected.
 */

import { normalizeText } from "./text.ts";
import type { Company, OrderMessage, OrderThread, RouteDecision } from "./types.ts";

/**
 * Words that release the order. Matched after normalisation, never on raw text.
 *
 * Arabic glues و and ف to the front of a verb, so "حط السعر وابعت" is the same
 * release as "ابعت". Missing that would leave him talking to a manager who never
 * sends anything.
 */
const RELEASE = /(^|\s)[وف]?(ابعت|ابعتها|ابعته|نفذ|نفذها|send|ship)(\s|$)/;

/**
 * Ways of saying no. "متبعتش" contains "بعت", and "ابعتش" contains "ابعت": a
 * substring test would read a stop order as a go-ahead, which is the one mistake
 * in this file that would send work he told the manager not to send.
 */
const NEGATED = ["متبعت", "ابعتش", "ابعتهاش", "ابعتهاوش", "بلاش تبعت", "لا تبعت", "مت بعت", "استنى", "استني", "مش دلوقتي"];

export function isRelease(text: string): boolean {
  const value = normalizeText(text);
  if (!value) return false;
  if (NEGATED.some((phrase) => value.includes(phrase))) return false;
  return RELEASE.test(value);
}

/** A message that only releases the order carries no detail of its own. */
export function isReleaseOnly(text: string): boolean {
  const value = normalizeText(text);
  if (!isRelease(value)) return false;
  const rest = value
    .replace(RELEASE, " ")
    .replace(/(^|\s)(كده|دلوقتي|حالا|بقى|يا معلم)(\s|$)/g, " ")
    .trim();
  return rest.length < 2;
}

/** What he told the manager, in his words. The release itself is not a detail. */
export function notesOf(thread: OrderThread | undefined): string[] {
  if (!thread) return [];
  return thread.messages
    .filter((message) => message.role === "user")
    .map((message) => message.text.trim())
    .filter((text) => text.length > 0 && !isReleaseOnly(text));
}

/** The order as the desk should read it: his original words, then what he added. */
export function orderObjective(objective: string, notes: string[] | undefined): string {
  const base = objective.trim();
  const extra = (notes ?? []).map((note) => note.trim()).filter(Boolean);
  if (!extra.length) return base;
  return [base, "كلام صاحب الشركة زيادة على الأمر:", ...extra.map((note) => `- ${note}`)].join("\n");
}

function words(text: string): string[] {
  return normalizeText(text).split(" ").filter(Boolean);
}

/**
 * Too thin to brief a desk. A two-word order ("سعر القميص") gives a department
 * nothing to work from, and the honest move is to ask rather than to spend a
 * turn guessing what he meant.
 */
export function tooThinToBrief(objective: string): boolean {
  return words(objective).length < 3;
}

function managerSays(text: string, at: string, kind: "question" | "note" = "question"): OrderMessage {
  return { role: "manager", text, at, kind };
}

/**
 * The opening words of the two lines the manager writes when he is *not* asking:
 * he took the detail, or he sent the order. A message written before `kind`
 * existed is read by these words, so an old acknowledgement does not surface as
 * a question he still owes.
 */
const NOTE_OPENERS = ["تمام، سجلت", "تمام.", "ماشي، بعتها"];

export function isQuestionMessage(message: OrderMessage): boolean {
  if (message.role !== "manager") return false;
  if (message.kind) return message.kind === "question";
  return !NOTE_OPENERS.some((opener) => message.text.trim().startsWith(opener));
}

function lastManagerLine(thread: OrderThread): string {
  const found = [...thread.messages].reverse().find((message) => message.role === "manager");
  return found?.text ?? "";
}

export function lastWord(thread: OrderThread | undefined): string {
  return thread ? lastManagerLine(thread) : "";
}

/**
 * The manager's opening question, or null when the order can go straight out.
 *
 * Two cases, both real: nothing fitted a department, or there is not enough in
 * the order to brief one. Anything else runs, because a manager who asks about
 * a clear order is a manager who wastes his time.
 */
export function managerOpening(input: {
  company: Company;
  objective: string;
  route: RouteDecision;
  at: string;
}): OrderThread | null {
  const { company, objective, route, at } = input;
  const thin = tooThinToBrief(objective);
  if (!route.triage && !thin) return null;

  const desk = route.departmentKeys.length
    ? company.departments.find((candidate) => candidate.key === route.departmentKeys[0]) ?? null
    : null;

  const text = route.triage
    ? [
        `الأمر «${objective.trim()}» مش واضح لي يمسكه مين.`,
        "قولّي القسم اللي تعتقد إنه له، أو اكتب المطلوب بالظبط (المنتج، الكمية، والسعر لو فيه سعر) وأنا أبعتها.",
        "ولو عايز رأيي، اكتب اللي في دماغك وأنا أقولك شايفها لمين.",
      ].join(" ")
    : [
        `«${objective.trim()}» قليل عليّ عشان أبعتها لقسم ${desk?.name ?? "من غير اسم"} من غير ما القسم يخمّن.`,
        "اكتب لي المطلوب بالظبط، وأي رقم أو ميعاد يهم.",
      ].join(" ");

  return { messages: [managerSays(text, at)], awaiting: true, cleared: false, revision: 0 };
}

/**
 * The manager's question on an order the reviewer stopped. It quotes the
 * reviewer's sentence, because that is the thing that has to change.
 */
export function managerOnHold(input: {
  company: Company;
  thread: OrderThread | undefined;
  reviewerLine: string;
  at: string;
}): OrderThread {
  const thread = input.thread ?? { messages: [], awaiting: false, cleared: false, revision: 0 };
  const text = [
    `التسليم اترفض من ${input.company.reviewer.name}، والسبب: ${input.reviewerLine}`,
    "عايز أعدّل إيه؟ قولّي وأنا أبعتها تاني بنفس الشغل اللي اتعمل، مش من الأول.",
  ].join(" ");
  return {
    ...thread,
    messages: [...thread.messages, managerSays(text, input.at)],
    awaiting: true,
    cleared: false,
  };
}

/**
 * The manager asks something the order has to answer before any desk starts -
 * the settled price, for instance. Same thread, so the answer comes back to the
 * same place whether he was asked about the department, the details or the price.
 */
export function managerAsking(input: {
  company: Company;
  text: string;
  at: string;
  thread?: OrderThread;
}): OrderThread {
  const thread = input.thread ?? { messages: [], awaiting: false, cleared: false, revision: 0 };
  return {
    ...thread,
    messages: [...thread.messages, managerSays(input.text, input.at)],
    awaiting: true,
    cleared: false,
  };
}

/**
 * He said send it, but nothing in the order - his words or his notes - names a
 * department that owns it. The manager says so instead of dispatching to nobody:
 * an order that goes out with no desk is a spent turn with no work behind it.
 */
export function managerStillUnsure(input: { company: Company; thread: OrderThread; at: string }): OrderThread {
  const text = [
    "لسه مش عارف مين يمسك الأمر ده.",
    "قولّي القسم، أو زوّد تفصيلة تخلي القسم يبان (المنتج، العميل، أو المطلوب بالتحديد)، وبعدها قولّي «ابعت كده».",
  ].join(" ");
  return {
    ...input.thread,
    messages: [...input.thread.messages, managerSays(text, input.at)],
    awaiting: true,
    cleared: false,
  };
}

/**
 * He answered. Either he released the order, or the manager took the detail and
 * asks for the go-ahead. Nothing runs from this function: it only says whether
 * the order may go out.
 */
export function managerReply(input: {
  company: Company;
  thread: OrderThread;
  text: string;
  at: string;
}): { thread: OrderThread; dispatch: boolean } {
  const said = input.text.trim();
  const messages: OrderMessage[] = [...input.thread.messages, { role: "user", text: said, at: input.at }];

  if (isRelease(said)) {
    const notes = notesOf({ ...input.thread, messages });
    const text = notes.length
      ? "ماشي، بعتها بالتفاصيل اللي قلتها."
      : "ماشي، بعتها كده.";
    return {
      thread: { messages: [...messages, managerSays(text, input.at, "note")], awaiting: false, cleared: true, revision: input.thread.revision },
      dispatch: true,
    };
  }

  const notes = notesOf({ ...input.thread, messages });
  const counted = notes.length === 1 ? "ملاحظة واحدة" : `${notes.length} ملاحظات`;
  const text = notes.length
    ? `تمام، سجلت: ${said}. الأمر بقى فيه ${counted} منك. لو ده المطلوب قولّي «ابعت كده» وأنا أبعتها.`
    : `تمام. لو ده المطلوب قولّي «ابعت كده» وأنا أبعتها.`;
  return {
    thread: { messages: [...messages, managerSays(text, input.at, "note")], awaiting: true, cleared: false, revision: input.thread.revision },
    dispatch: false,
  };
}

/** What he reads on the order: the manager's latest sentence, attributed once. */
export function threadAnswer(company: Company, thread: OrderThread): string {
  return `${company.manager.name}: ${lastManagerLine(thread)}`.trim();
}
