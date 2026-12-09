import type { JoinedResult, ReviewResult, Team } from "./types.ts";

/**
 * The reviewer's job: read the joined deliverable the way the person who asked
 * would read it, and refuse it if it does not meet the standard.
 *
 * These are real checks, not decoration. Each one exists because a draft can
 * pass every other gate and still be something you would not send: a price
 * asked for and missing, a number of facts asked for and not delivered, formal
 * Arabic when the person asked for Egyptian, a placeholder left in, a model
 * name leaking into the text.
 *
 * The reviewer never sees the chat, only the deliverable and the request.
 */

export type ReviewCheck = {
  code: string;
  /** What is wrong, in the words a person would use. */
  note: string;
};

const PROVIDER_WORDS = [
  "gemini", "openai", "gpt", "claude", "anthropic", "llama", "mistral",
  "نموذج لغوي", "الموديل", "الذكاء الاصطناعي المستخدم",
];

/** Words a person actually uses when they write Egyptian colloquial. */
const COLLOQUIAL_MARKERS = /(عشان|مش |حاجة|دلوقتي|كده|يعني|بقى|اللي|ازاي|فين|بتاع|زي |خالص|بس |عايز|بيبقى|اتعلم|عندك|معاك)/g;

const FORMAL_MARKERS = ["يُعد", "يتعين", "يمكنك الاستفادة", "نحن نقدم", "بالإضافة إلى ذلك", "فيما يتعلق"];

const PRICE_PATTERN = /\d+\s*(?:جنيه|ج\.م|EGP|جنية)/i;

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const SOCIAL_MARKERS: Array<{ pattern: RegExp; note: string }> = [
  { pattern: EMOJI, note: "في إيموجي، ودي صفحة خدمة مش بوست" },
  { pattern: /#\S+/, note: "في هاشتاج، ودي صفحة خدمة مش بوست" },
  { pattern: /(ابعت لنا|ابعتلنا|كلمنا|تواصل معانا|اللينك في البايو|\bDM\b|واتساب)/i, note: "في نداء بوست (ابعت لنا / كلمنا)، وصفحة الخدمة مش بوست" },
  { pattern: /(تكسر الدنيا|يلا بينا|خلاص كلام|عايز تعمل شغل)/, note: "في مبالغة أو كلام بوستات، وصفحة الخدمة عايزة كلام هادي" },
];

/** "٣ حقائق" / "3 نقاط" / "خمس أفكار" - how many things were asked for. */
function askedCount(task: string): number | null {
  const arabicDigits: Record<string, number> = {
    "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9,
  };
  const words: Record<string, number> = {
    "حقيقة": 1, "حقائق": 1, "نقطة": 1, "نقاط": 1, "فكرة": 1, "أفكار": 1, "بند": 1, "بنود": 1,
  };
  const match = task.match(/([٠-٩0-9]+)\s*(حقائق|حقيقة|نقاط|نقطة|أفكار|فكرة|بنود|بند)/);
  if (!match) return null;
  const raw = match[1];
  const parsed = /^[٠-٩]+$/.test(raw)
    ? Number([...raw].map((digit) => arabicDigits[digit] ?? 0).join(""))
    : Number(raw);
  if (!Number.isFinite(parsed) || !words[match[2]]) return null;
  return parsed;
}

/** Egyptian digits are what a person actually writes; the checks read them. */
function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function countItems(body: string): number {
  const numbered = body.split("\n").filter((line) => /^\s*(?:[٠-٩0-9]+[).\-]|[-*•])\s+\S/.test(line));
  return numbered.length;
}

export function reviewDeliverable(input: {
  task: string;
  joined: JoinedResult;
  /** Members whose part never arrived. A missing part is a defect, not a detail. */
  incomplete?: string[];
}): ReviewResult {
  const { task, joined, incomplete } = input;
  const body = joined.body.trim();
  const readable = normalizeDigits(body);
  const checks: ReviewCheck[] = [];

  if (!body) {
    checks.push({ code: "empty", note: "مفيش نص أصلاً، مفيش حاجة أتراجع." });
  }

  if (incomplete && incomplete.length > 0) {
    checks.push({ code: "incomplete", note: `ناقص شغل ${incomplete.join("، ")}.` });
  }

  const wantsPrice = /سعر|بكام|تكلفة|جنيه/i.test(task);
  if (wantsPrice && !PRICE_PATTERN.test(readable)) {
    checks.push({ code: "missing_price", note: "السعر مطلوب في الطلب ومش موجود في النص بالجنيه." });
  }

  // Two members can each write a plausible price and the page then contradicts
  // itself. One price is the whole point of asking for a price.
  const prices = [...new Set([
    ...(readable.match(/\d+\s*(?:جنيه|ج\.م|EGP|جنية)/gi) ?? [])
      .map((hit) => `${Number(hit.match(/\d+/)![0])} جنيه`),
    // People write "ألفين جنيه" as often as "٢٠٠٠ جنيه", and both are a price.
    ...(readable.match(/(?:ألفين|الفين|ألف|الف|مليونين|مليون)/g) ?? [])
      .map((word) => ({
        "ألفين": "2000 جنيه", "الفين": "2000 جنيه",
        "ألف": "1000 جنيه", "الف": "1000 جنيه",
        "مليونين": "2000000 جنيه", "مليون": "1000000 جنيه",
      } as Record<string, string>)[word]),
  ])];
  if (prices.length > 1) {
    checks.push({
      code: "conflicting_price",
      note: `في أكتر من سعر في الصفحة (${prices.join(" و")})، ولازم يبقى سعر واحد.`,
    });
  }

  const wanted = askedCount(task);
  if (wanted !== null && countItems(body) < wanted) {
    checks.push({
      code: "missing_facts",
      note: `الطلب فيه ${wanted} نقط، والنص فيه ${countItems(body)} بس.`,
    });
  }

  if (/عامية/.test(task)) {
    const hits = (readable.match(COLLOQUIAL_MARKERS) ?? []).length;
    if (hits < 3) {
      checks.push({ code: "not_colloquial", note: "النص مش بالعامية المصرية اللي الطلب طلبها." });
    }
  }

  const formal = FORMAL_MARKERS.filter((marker) => readable.includes(marker));
  if (formal.length > 0) {
    checks.push({ code: "formal_register", note: `الكلام رسمي (${formal[0]})، والمطلوب عامية مصرية.` });
  }

  const leaked = PROVIDER_WORDS.filter((word) => readable.toLowerCase().includes(word.toLowerCase()));
  if (leaked.length > 0) {
    checks.push({ code: "provider_name", note: `في اسم تقني مش المفروض يظهر للناس: ${leaked[0]}.` });
  }

  const social = SOCIAL_MARKERS.filter((marker) => marker.pattern.test(readable));
  if (social.length > 0) {
    checks.push({ code: "social_post", note: social[0].note + "." });
  }

  if (/TODO|XXX|\{\{|\[\[|\.\.\./.test(readable)) {
    checks.push({ code: "placeholder", note: "في مكان فاضي أو حاجة ناقصة في النص." });
  }

  if (body.length > 1400) {
    checks.push({ code: "too_long", note: `النص طويل (${body.length} حرف)، لازم يتقصّر.` });
  }

  const verdict = checks.length === 0 ? "approve" : "revise";
  return { verdict, findings: checks, reviewedBody: body };
}

/** The one line the person reads under the result. */
export function reviewLine(review: ReviewResult): string {
  if (review.verdict === "approve") return "المراجعة: مقبول.";
  return `المراجعة: محتاج تعديل — ${review.findings.map((finding) => finding.note).join(" ")}`;
}

export function reviewerOf(team: Team) {
  return team.members.find((member) => member.role === "reviewer") ?? null;
}
