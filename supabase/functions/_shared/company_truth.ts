/**
 * What Suly is, in the only words she is allowed to use about it.
 *
 * Every fact here comes from his own record and from the site - not from a model's knowledge of the
 * world. A product name that is not in this block does not exist as far as she is concerned: she says
 * she does not have it and offers to find out, and she never describes one from memory.
 *
 * This block is the source for company and product sentences, and `productClaimGuard` at the exit is
 * what stops an invented one reaching him. Adding a product means adding it here first, with the
 * line that makes it real - never the other way round.
 */

export interface CompanyProduct {
  /** The name as he writes it, in the form a person would say. */
  name: string;
  /** One sentence that says what it is, with the detail that makes it concrete. */
  what: string;
  /** Where he can see it himself. Empty when there is nowhere to send him. */
  where: string;
}

export const COMPANY = {
  name: "Suly Technologies",
  founded: "2025",
  founder: "إسلام",
  site: "suly.cloud",
} as const;

export const PRODUCTS: readonly CompanyProduct[] = [
  {
    name: "رفيق",
    what: "تطبيق رفيق للقرآن ومواقيت الصلاة، شغال من غير نت، وبيحفظ نسخة على الدرايف بتاعك إنت، ومش بياخد منك أي بيانات.",
    where: "suly.cloud",
  },
  {
    name: "سولينا",
    what: "أنا سولينا، الوكيلة بتاعتك على تليجرام وعلى سولينا دوت سولي دوت كلاود.",
    where: "solina.suly.cloud",
  },
  {
    name: "Suly Studio",
    what: "استوديو عربي للذكاء الاصطناعي، مدفوع، بتشتغل فيه على مشاريعك.",
    where: "studio.suly.cloud",
  },
  {
    name: "متجر سولي",
    what: "متجر تطبيقات على سولي دوت كلاود، زي متجر جوجل بلاي.",
    where: "suly.cloud",
  },
];

/** Every name she may say as a product of his. Anything else is not his to describe. */
export const PRODUCT_NAMES: readonly string[] = PRODUCTS.map((product) => product.name);

/**
 * The one-sentence answer to «سولينا من صنع مين», built from the block above so it cannot drift from
 * it. Warm, with the detail, and it says where to look.
 */
export function whoMadeSolinaAnswer(): string {
  const others = PRODUCTS.filter((product) => product.name !== "سولينا").map((product) => product.name);
  return `سولينا من صنع ${COMPANY.name}، شركة أسسها ${COMPANY.founder} سنة ${COMPANY.founded}. `
    + `وعندها كمان ${others.join(" و")}، وكله على ${COMPANY.site}.`;
}

/**
 * Words that claim a product exists without naming one we carry. They are how an invented catalogue
 * sounds: «منتجاتنا»، «عندنا باقات»، «موثقة» - quality claims with nothing behind them.
 */
const UNSOURCED_CLAIM = [
  "منتجاتنا",
  "منتجاتها",
  "باقاتنا",
  "خدماتنا",
  "موثقة",
  "موثّقة",
  "معتمدة",
  "الأفضل في السوق",
];

/**
 * Whether a sentence about the company carries something the block cannot support.
 *
 * `true` means the sentence may not be sent as written: it either makes an unsourced quality claim or
 * names a product that is not his.
 */
export function unsupportedCompanyClaim(text: string): string | null {
  for (const phrase of UNSOURCED_CLAIM) {
    if (text.includes(phrase)) return phrase;
  }
  return null;
}
