/**
 * The reviewer's read of a finished job.
 *
 * She reads the deliverable and the request, never the conversation, and never
 * a part she wrote. Every check here is something a person would actually send
 * back: a price that was asked for and is missing, a placeholder left in, a
 * formal reply to a request for Egyptian, a department that never answered, two
 * departments contradicting each other in the same deliverable.
 *
 * The checks are deterministic so they can be tested and so the same job gets
 * the same verdict twice. A model reviewer can replace the judgement later; it
 * cannot remove these checks.
 */

import { normalizeText } from "./text.ts";
import type { Company, ReviewFinding, ReviewVerdict } from "./types.ts";
import type { Conflict, JoinedResult, MemberOutcome } from "../agent_team/types.ts";

const PLACEHOLDER = /\[[^\]]{1,60}\]|\bTODO\b|\bTBD\b|lorem ipsum|\bxxx+\b/i;
const FORMAL_MARKERS = ["يرجى", "يُرجى", "نرجو", "يمكنكم", "فضلا", "السادة", "بناء على", "نود ان", "نتشرف", "بخصوص"];
const DIALECT_REQUEST = ["عاميه", "عامية", "مصري", "بلدي", "colloquial", "egyptian"];
const PRICE_REQUEST = ["سعر", "بكام", "تكلفه", "تكلفة", "ميزانيه", "ميزانية", "price", "cost", "budget", "quote"];
/** A number with a currency after it. "4 منشورات" is not a price. */
const PRICE_VALUE = /\d[\d.,]*\s*(?:جنيه|ج\.م|ريال|درهم|دولار|يورو|EGP|SAR|AED|USD|EUR|\$)/i;
/** The same figure, matched with its currency, for reading the prices a delivery carries. */
const pricePattern = (): RegExp => /(\d[\d.,]*)\s*(?:جنيه|ج\.م|ريال|درهم|دولار|يورو|EGP|SAR|AED|USD|EUR|\$)/gi;
const INTERNAL_LEAK = /dept:|jobKey|slotKey|artifact_key|memberId|member_id|"\{|\bundefined\b/i;
const MAX_DELIVERABLE_CHARS = 6000;

function mentions(haystack: string, needles: string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

/**
 * The frames that make a figure context rather than a second offer.
 *
 * Measured on 14 Dec: an honest offer read «السعر المقترح: 120 جنيه (مقترح لأن سعر القطن الصيفي في
 * السوق المصري بين 100 و150 جنيه…)» and the contradiction check held it for carrying 120 and 150.
 * One price with its reasoning is one price. A market range, a comparison, a cost or an older price
 * is how a person justifies an offer, and a gate that forbids the justification would hold every
 * honest offer he ever gets. So only figures whose own clause names no such frame count as offers.
 */
const CONTEXT_CUES: RegExp[] = [
  /(?:^|\s)بين(?:\s|$)/u, // a range: بين 100 و150
  /يتراوح/u,
  /السوق/u,
  /(?:^|\s)سوق(?:\s|$)/u,
  /منافس/u, // competitors
  /متوسط/u, // average
  /تكلف/u, // cost
  /سابق/u, // a previous price
  /قبل\s+(?:كده|كدا|ذلك)/u,
  /مقارن/u, // compared with
  /أرخص/u,
  /أغلي|أغلى/u,
  /\brange\b/iu,
  /\bmarket\b/iu,
  /\bcompetitor/iu,
  /\baverage\b/iu,
  /\bcost/iu,
  /\bprevious\b/iu,
  /\bcompared\b/iu,
];

/** The delivery cut where a person would cut it: sentences, lines, commas, parentheses. */
function clausesOf(text: string): string[] {
  return text.split(/[.!؟\n؛،]+|[()]/u).map((part) => part.trim()).filter(Boolean);
}

/** The prices this delivery offers as its own, ignoring the figures it uses to justify them. */
function offeredPrices(numeric: string): string[] {
  const offered: string[] = [];
  for (const clause of clausesOf(numeric)) {
    if (CONTEXT_CUES.some((cue) => cue.test(clause))) continue;
    for (const match of clause.matchAll(pricePattern())) offered.push(match[1].replace(/[.,]$/, ""));
  }
  return offered;
}

/**
 * The digits a person actually writes.
 *
 * A price written «١٢٠ جنيه» is a price, and the checks below read numbers, so the Arabic-Indic and
 * Persian digits are mapped to ASCII before anything is matched. Measured on 14 Dec: the desk writes
 * in Egyptian and the objective it was given carried «١٢٠», so a delivery that did carry the figure
 * could still be held for carrying none.
 */
function asciiDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, ".");
}

export function reviewCompanyWork(input: {
  company: Company;
  objective: string;
  joined: JoinedResult;
  outcomes: MemberOutcome[];
  conflicts?: Conflict[];
}): ReviewVerdict {
  const { company, joined, outcomes } = input;
  const body = joined.body.trim();
  const request = normalizeText(input.objective);
  const findings: ReviewFinding[] = [];

  const silent = outcomes.filter((outcome) => !outcome.content.trim());
  for (const outcome of silent) {
    findings.push({
      code: "empty_part",
      note: `${outcome.memberName} مردّش بأي شغل، والتسليم فيه جزء ناقص.`,
    });
  }

  if (body && PLACEHOLDER.test(body)) {
    findings.push({ code: "placeholder", note: "في مكان فاضي في التسليم زي [كذا] أو TODO، ده مش تسليم." });
  }

  const numeric = asciiDigits(body);
  if (mentions(request, PRICE_REQUEST) && body && !PRICE_VALUE.test(numeric)) {
    findings.push({ code: "missing_price", note: "الطلب فيه سعر أو تكلفة، والتسليم مفيهوش أي رقم." });
  }

  if (mentions(request, DIALECT_REQUEST) && body && mentions(normalizeText(body), FORMAL_MARKERS)) {
    findings.push({ code: "dialect", note: "الطلب كان بالعامية والرد فيه لغة رسمية." });
  }

  if (body.length > MAX_DELIVERABLE_CHARS) {
    findings.push({
      code: "too_long",
      note: `التسليم ${body.length} حرف، وده طويل أكتر من اللي حد هيقرأه في مهمة واحدة.`,
    });
  }

  if (body && INTERNAL_LEAK.test(body)) {
    findings.push({ code: "internal_leak", note: "في التسليم اسم تقني من جوه النظام، مش من كلام الناس." });
  }

  // Two prices in one deliverable is two departments contradicting each other in
  // front of him, which is the defect he would notice before any other. A figure the
  // delivery frames as context is not an offer, so it is not a second price.
  const distinctPrices = [...new Set(offeredPrices(numeric))];
  if (distinctPrices.length > 1) {
    findings.push({
      code: "contradiction",
      note: `التسليم فيه أكتر من سعر: ${distinctPrices.slice(0, 3).join(" و")}. لازم سعر واحد.`,
    });
  }

  for (const conflict of input.conflicts ?? []) {
    const names = conflict.members
      .map((memberId) => outcomes.find((outcome) => outcome.memberId === memberId)?.memberName ?? memberId)
      .join(" و");
    findings.push({ code: "contradiction", note: `${names} كتبوا نفس الحاجة بشكلين مختلفين، ولازم يتفقوا قبل التسليم.` });
  }

  if (!findings.length) {
    return {
      verdict: "approve",
      findings,
      line: `${company.reviewer.name}: التسليم عدّى، ومفيش حاجة توقفه.`,
    };
  }

  return {
    verdict: "revise",
    findings,
    line: `${company.reviewer.name}: التسليم موقوف، والسبب: ${findings[0].note}`,
  };
}
