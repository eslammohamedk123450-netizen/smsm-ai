/**
 * Whose company is he asking about.
 *
 * Two different companies live in one conversation: the company he built inside Solina (AD, with its
 * departments and people) and Suly Technologies, the company that built her. On 13 Dec she answered
 * «عندي شركات اي دلوقتي» with «المسجل عندي شركة واحدة: سولي تكنولوجيز» and «الشركه بتاعتي اسمها اي»
 * with «اسم شركتك سولي». That is not a wrong fact, it is the wrong company: it erases the thing he
 * just built and replaces it with the one he built it at.
 *
 * So the question decides the source before anything is composed, and the two never borrow each
 * other's words. When the words are genuinely ambiguous, both are named in one breath.
 */

import { COMPANY, PRODUCTS, whoMadeSolinaAnswer } from "./company_truth.ts";

export type CompanyTier = "his" | "suly" | "both";

export interface HisCompany {
  name: string;
  field: string;
  departments: readonly string[];
  manager?: string;
  coordinator?: string;
  reviewer?: string;
  employees?: readonly string[];
}

/**
 * Which company a question is about, decided from his words alone.
 *
 * «شركتي»، «الشركات اللي عندي»، «عندي شركات ايه»، «اسم الشركه بتاعتي» are his company. «سولينا من صنع
 * مين»، «شركات سولي»، «منتجات الشركة» are Suly. A question that names neither but asks about companies
 * in the plural is ambiguous and gets both, because picking one is how the wrong answer was produced.
 */
export function companyTierFor(text: string): CompanyTier | null {
  const t = text.trim();
  if (!t) return null;
  const hisOwn = /(شركتي|شركتى|الشركة بتاعتي|الشركه بتاعتي|بتاعتي|اللي عندي|عندي شركا|شركاتي|شركاتى)/u.test(t);
  // `i` on the Latin half: «Suly-Technologies» and «suly» are the same company, and without the flag
  // the detector only knew the lower-case spelling, so a question naming the company in its written
  // form was not a company question at all.
  const suly = /(سولي|سولينا|suly|الشركة اللي عاملة|مين عامل|من صنع|منتجات)/iu.test(t);
  // «مين مؤسس الشركة؟» names no company at all, and it used to be answered from Suly's card. The
  // founder-and-founding questions are Suly's side unless his own words are in the sentence, which is
  // checked first: «مين مؤسس شركتي» is his company, and the record does not hold a founder to recite.
  const founding = /(مؤسس|اتأسست|تأسست|نشأت|founded|founder)/iu.test(t) && /(الشرك|شركه|شركة|company|suly)/iu.test(t);
  if (hisOwn && !suly && !founding) return "his";
  if ((suly || founding) && !hisOwn) return "suly";
  if (hisOwn && (suly || founding)) return "both";
  return null;
}

/** True when the question asks for more depth than the first answer gave. */
export function asksForDetail(text: string): boolean {
  return /(تفاصيل|تفصيل|اكتر|أكتر|كل حاجة|اشرحي|قوليلي كل)/u.test(text);
}

/**
 * What she may not say, on any tier. These are the file-reading tells: the moment she narrates the
 * record, he stops believing she knows anything.
 */
const REGISTER_TELLS = [
  "المسجل عندي",
  "المسجّل عندي",
  "في البيانات",
  "الملف بيقول",
  "حسب اللي عندي",
  "من قاعدة البيانات",
  "الداتا بتقول",
  "اللي مسجل",
];

/** Removes a record-narrating clause, keeping the sentence that carries the fact. */
export function stripRegisterTells(text: string): string {
  let out = text;
  for (const tell of REGISTER_TELLS) {
    if (!out.includes(tell)) continue;
    const at = out.indexOf(tell);
    const end = (() => {
      const stops = [".", "؟", "!", "\n"];
      let best = out.length;
      for (const stop of stops) {
        const idx = out.indexOf(stop, at);
        if (idx >= 0 && idx < best) best = idx + 1;
      }
      return best;
    })();
    out = (out.slice(0, at) + out.slice(end)).replace(/\s{2,}/g, " ").trim();
  }
  return out;
}

/** The company he built, said the way someone who works there would say it. */
export function hisCompanyAnswer(company: HisCompany | null): string {
  if (!company) {
    return "لسه معندكش شركة جوه سولينا. تحب نبدأ واحدة؟";
  }
  const parts: string[] = [];
  parts.push(`عندك ${company.name}${company.field ? ` في مجال ${company.field}` : ""}`);
  const people: string[] = [];
  if (company.manager) people.push(`${company.manager} بيدير`);
  if (company.coordinator) people.push(`${company.coordinator} بينسّق`);
  if (company.reviewer) people.push(`${company.reviewer} بتراجع`);
  for (const employee of company.employees ?? []) people.push(`${employee} معاك في الفريق`);
  if (people.length > 0) parts.push(people.join("، "));
  if (company.departments.length > 0) {
    parts.push(`وفيها ${company.departments.length} أقسام: ${company.departments.join("، ")}`);
  }
  return `${parts.join(". ")}.`;
}

/** Suly's side, from the truth block only. */
export function sulyAnswer(): string {
  const list = PRODUCTS.map((product) => `${product.name}: ${product.what}`).join("\n");
  return `${COMPANY.name}، أسسها ${COMPANY.founder} سنة ${COMPANY.founded}. ودي منتجاتها:\n${list}\nكل ده على ${COMPANY.site}.`;
}

/** Where the rest of a long answer lives, offered rather than dumped. */
export function detailPointer(): string {
  return `التفاصيل كلها على ${COMPANY.site}/company، وتحب أجيبلك منها اللي تحتاجه؟`;
}

/**
 * His own company has no page on the site, so the pointer above would send him to somebody else's
 * company. What his record holds is what she can say, and the honest end of a long answer is that.
 */
function hisDetailLine(): string {
  return "ده اللي عندي عن شركتك: الاسم، والمجال، والأقسام، والفريق. لو عايز حاجة معينة فيها، اسألني عنها بالإسم.";
}

/**
 * The answer to a company question, resolved in the order that cannot confuse the two companies.
 *
 * Depth follows his asking: one or two sentences first, the pointer when he asks for more. The first
 * answer never dumps, and the third ask never repeats the first.
 */
export function answerCompanyQuestion(text: string, company: HisCompany | null, depth = 0): string | null {
  const tier = companyTierFor(text);
  if (!tier) return null;
  const detail = asksForDetail(text) || depth >= 2;
  const parts: string[] = [];
  if (tier === "his" || tier === "both") parts.push(hisCompanyAnswer(company));
  if (tier === "suly" || tier === "both") {
    parts.push(tier === "suly" && /من صنع|مين عامل/u.test(text) && !detail ? whoMadeSolinaAnswer() : sulyAnswer());
  }
  if (detail) parts.push(tier === "his" ? hisDetailLine() : detailPointer());
  return stripRegisterTells(parts.join("\n\n"));
}

/**
 * The subject of a follow-up question, carried from the turn before it.
 *
 * «تفاصيل اكتر» at 01:52 has no subject of its own and resolved to nothing, which is the search-box
 * behaviour he is objecting to. A conversation carries its subject: if the last company question was
 * about his company, «تفاصيل اكتر» is about his company. The carry lasts one turn - it is the previous
 * turn's resolved tier, not a running topic - and it is only used when the current words name no
 * company at all, so a new subject always wins.
 */
export function resolveCompanySubject(
  text: string,
  previousTier: CompanyTier | null,
): { tier: CompanyTier | null; carried: boolean } {
  const own = companyTierFor(text);
  if (own) return { tier: own, carried: false };
  const followUp = asksForDetail(text) || /^(و|طب|طيب|وبعدين|كمّل|كمل)/u.test(text.trim()) || text.trim().length <= 12;
  if (previousTier && followUp) return { tier: previousTier, carried: true };
  return { tier: null, carried: false };
}

/** The answer to a company question or its follow-up, with the subject carried when it has none. */
export function answerCompanyTurn(
  text: string,
  company: HisCompany | null,
  previousTier: CompanyTier | null,
  depth = 0,
): { answer: string | null; tier: CompanyTier | null } {
  const { tier, carried } = resolveCompanySubject(text, previousTier);
  if (!tier) return { answer: null, tier: null };
  const detail = asksForDetail(text) || depth >= 2;
  const parts: string[] = [];
  if (tier === "his" || tier === "both") parts.push(hisCompanyAnswer(company));
  if (tier === "suly" || tier === "both") {
    parts.push(tier === "suly" && /من صنع|مين عامل/u.test(text) && !detail ? whoMadeSolinaAnswer() : sulyAnswer());
  }
  if (detail) parts.push(tier === "his" ? hisDetailLine() : detailPointer());
  return { answer: stripRegisterTells(parts.join("\n\n")), tier };
}
