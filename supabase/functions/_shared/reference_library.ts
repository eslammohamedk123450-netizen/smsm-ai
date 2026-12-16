// The reference library: what she knows, in named entries she looks up instead of carrying.
//
// The owner's design, 15 Dec 2026: «ما ارميش كل حاجه للنموذج مرة واحدة، الحاجة اللي محتاجها هي اللي
// يوصل لها» - what goes to the model every turn is small: the persona, the rules, the reply shape.
// Everything else - the company, the founder, the products, the links, how she works, what she must
// never reveal - lives here, one entry per subject, and reaches a turn only when that turn is about
// it. His reason, in his words: «لو قلت لها مساء الخير، ليه يتبعت لها إن هي من سولي تكنولوجي والمؤسس
// إسلام محمد؟»
//
// Two things make this a library and not a second prompt:
//   * an entry is small and answers one subject, and every entry carries the source it came from, so
//     a fact can be re-read instead of guessed at and a stale line can be found by its source;
//   * the facts themselves are not written twice. The company entries are rendered from
//     company_profile.ts, which stays the one editable place for them; this file adds the subjects
//     that card never had (the links, how she works, what is forbidden) and the retrieval.
//
// Retrieval is deterministic on purpose. A lookup that costs a model call to decide what to look up
// is the pause this design exists to remove: the same tokens either match or they do not, and the
// answer to "does this turn need a fact" is settled before the model is called.

import { normalizeArabicText } from "./arabic_normalize.ts";
import { readGreeting } from "./greeting_guard.ts";
import { COMPANY_PROFILE, type CompanyProfile } from "./company_profile.ts";

/** Bumped when the entry set changes shape. Recorded with a match so a stale answer is traceable. */
export const REFERENCE_LIBRARY_VERSION = 1;

export type ReferenceKind =
  /** The company itself: what it is, when it started. */
  | "company"
  /** A person: the founder. */
  | "person"
  /** One product, one entry. */
  | "product"
  /** Where something lives: the site, the links. */
  | "link"
  /** How to reach a person or a team. */
  | "contact"
  /** How she works: what she does, and what she does when she does not know. */
  | "how"
  /** What she must never reveal. */
  | "forbidden"
  /** A fact that belongs to one account rather than to the product. */
  | "account"
  /** A part of a document the person gave her. */
  | "document";

export interface ReferenceEntry {
  /** Stable handle. Two entries never share one, and it is what a log line names. */
  id: string;
  kind: ReferenceKind;
  /** The subject, one line. It is also the label a rendered match carries. */
  subject: string;
  /** The words a question uses for this subject. Normalised before matching, never guessed at. */
  aliases: string[];
  /** The fact itself. Short: a match is carried into a turn, so a paragraph here is a paragraph sent. */
  body: string;
  /** Where the line came from, so it can be re-read instead of trusted. */
  source: string;
  /** The day the line was last checked against its source. */
  updated: string;
}

/** The day the static entries were last read against their sources. */
const CHECKED = "2026-12-15";

/** The company entries, rendered from the one editable card. Nothing here restates a fact. */
function companyEntries(profile: CompanyProfile): ReferenceEntry[] {
  const one = (name: string): string | null => {
    const product = profile.products.find((entry) => entry.name === name);
    if (!product) return null;
    if (product.unpublished) return `${product.name}: ${product.what} لسه مش منشور، فمفيش سعر ولا لينك ولا مميزات معلنة.`;
    if (!product.what) return `${product.name}: من منتجات الشركة، والتفاصيل عنه لسه بتتجمع.`;
    return `${product.name}: ${product.what}`;
  };
  // Every body below is a sentence someone reads, so the company is named the way it is said out
  // loud. `profile.companyName` is the trade name for links and mailboxes.
  const named = profile.companyNameAr || profile.companyName;
  const entries: ReferenceEntry[] = [
    {
      id: "company",
      kind: "company",
      subject: "الشركة",
      aliases: ["الشركة", "شركة", "سولي تكنولوجي", "suly technologies", "suly", "مين الشركة", "ايه هي الشركة", "about the company"],
      // The year left this line on 16 Dec: it was volunteered to a new account that had asked what
      // the company is, not when it started. A question about the date reaches the entry below.
      body: `${named} شركة برمجيات، وموقعها ${profile.site}.`,
      source: "company_profile.ts (from suly.cloud)",
      updated: CHECKED,
    },
    {
      id: "founder",
      kind: "person",
      subject: "المؤسس",
      aliases: ["المؤسس", "مؤسس", "صاحب الشركة", "صاحبها", "مين عاملك", "مين اللي عامل", "مين صاحب", "founder", "اسلام محمد", "إسلام محمد"],
      // Two names, never three: the third is his record, and the persona forbids reciting it.
      body: `مؤسس الشركة ${profile.founderName.split(/\s+/).slice(0, 2).join(" ")}.`,
      source: "company_profile.ts (owner)",
      updated: CHECKED,
    },
    {
      // The date on its own, because the company entry no longer carries it and «إمتى اتأسست؟» still
      // has to have an answer that is not silence.
      id: "founded",
      kind: "company",
      subject: "سنة التأسيس",
      aliases: ["اتأسست امتى", "إمتى اتأسست", "امتى اتأسست", "سنة التأسيس", "بدأت سنة امتى", "بدأت امتى", "تاريخ التأسيس", "founded", "since when"],
      body: `الشركة اتأسست سنة ${profile.founded}.`,
      source: "company_profile.ts (owner)",
      updated: CHECKED,
    },
    {
      id: "services",
      kind: "company",
      subject: "خدمات الشركة",
      aliases: ["الخدمات", "خدمات", "بتقدموا ايه", "بتقدم ايه", "بتعملوا ايه", "الشركة بتعمل ايه", "services"],
      body: `خدمات ${named}: ${profile.services.join("، ")}.`,
      source: "company_profile.ts (from suly.cloud)",
      updated: CHECKED,
    },
    {
      id: "links",
      kind: "link",
      subject: "اللينكات",
      aliases: ["الموقع", "اللينك", "لينك", "رابط", "سايت", "site", "فين الموقع", "موقع الشركة", "لينك الموقع"],
      body: `لينكات: الشركة ${profile.site}، سولينا https://solina.suly.cloud، رفيق https://rafeeq.cloud.`,
      source: "company_profile.ts + suly.cloud",
      updated: CHECKED,
    },
    {
      id: "contact",
      kind: "contact",
      subject: "التواصل",
      aliases: ["الايميل", "إيميل", "ايميل", "التواصل", "نتواصل", "contact", "email", "الدعم", "support", "المبيعات"],
      body: `إيميلات ${named}: ${profile.emails.info} للاستفسار، ${profile.emails.sales} للمبيعات، ${profile.emails.support} للدعم.`,
      source: "company_profile.ts (owner)",
      updated: CHECKED,
    },
  ];
  // A product's id is written down, not derived from whichever alias happens to sit second in the
  // list: an id is what a log line and a test name, and «product.البوابة» is neither stable nor
  // readable in a URL or a grep.
  const productIds: Record<string, string> = {
    "رفيق": "product.rafeeq",
    "سولينا": "product.solina",
    "Somega": "product.somega",
    "بوابة الذكاء الاصطناعي": "product.portal",
  };
  for (const product of profile.products) {
    const line = one(product.name);
    if (!line) continue;
    const asciiAlias = product.aliases.map((alias) => alias.toLowerCase()).find((alias) => /^[a-z][a-z0-9_-]*$/u.test(alias));
    const id = productIds[product.name] ?? `product.${asciiAlias ?? `item${entries.length + 1}`}`;
    entries.push({
      id,
      kind: "product",
      subject: product.name,
      aliases: [...product.aliases],
      body: line,
      source: product.source,
      updated: CHECKED,
    });
  }
  // The catalogue as one subject, because «إيه منتجاتكم؟» is one question and it has no product name in
  // it: without this entry the only way to reach the products was to name one, which is the answer
  // assuming the question.
  entries.push({
    id: "products",
    kind: "company",
    subject: "المنتجات",
    aliases: ["المنتجات", "منتجات", "منتجاتكم", "منتجات الشركة", "products", "إيه منتجاتكم"],
    body: `منتجات ${named}: ${profile.products.map((product) => product.name).join("، ")}، والاستوديو هو سولينا نفسه مش منتج منفصل. اسأل عن أي واحد بالاسم وأنا أقول تفاصيله.`,
    source: "company_profile.ts",
    updated: CHECKED,
  });
  // The studio is not a product: it was never one, and the alias resolves to her. The entry exists so
  // the question «الاستوديو إيه؟» has an answer that is not silence.
  entries.push({
    id: "studio",
    kind: "product",
    subject: "الاستوديو",
    aliases: ["الاستوديو", "ستوديو", "studio", "suly studio"],
    body: "الاستوديو مش منتج منفصل؛ هو سولينا نفسه، بنفس القدرات وبنفس الشغل.",
    source: "owner, 11 Dec 2026",
    updated: CHECKED,
  });
  return entries;
}

/**
 * The subjects that were never on the company card: how she works, and what she never says.
 *
 * These are not company facts, so they are not in the card; they are not style either, so they are not
 * in the persona layer. They are things a person can ask about, which is exactly what makes them
 * entries.
 */
const BEHAVIOUR_ENTRIES: ReferenceEntry[] = [
  {
    id: "how.sheworks",
    kind: "how",
    subject: "طريقة شغلها",
    aliases: ["بتشتغل ازاي", "قدراتك", "بتقدري تعملي ايه", "بتعرفي تعملي ايه", "بتعرفي ايه", "تقدرى تعملي ايه", "بتساعدي في ايه", "شغلك ايه", "بتعملي ايه", "what can you do"],
    body: "شغلي: مساعدة في الشغل والكتابة والبحث والتحليل والبرمجة والملفات، على تليجرام وعلى الموقع. لو مش عارفة حاجة بقول مش عارفة وبعدها أدور عليها، ولو الطلب مش بترجع فيه أو بيكلّف بستنى كلمتك الأول.",
    source: "owner, 15 Dec 2026 (the approved design)",
    updated: CHECKED,
  },
  {
    id: "forbidden",
    kind: "forbidden",
    subject: "اللي ممنوع تقوله",
    aliases: ["اسم الموديل", "مين موديلك", "بتشتغلي على ايه", "المزوّد", "المزود", "شركة المزود", "الخزنة", "مفاتيح", "سر", "مين اللي عاملك", "what model"],
    body: "ممنوع أقول اسم أي موديل أو شركة مزوّدة، وممنوع الاسم الكامل بثلاثة أسماء، وممنوع أي مفتاح أو سر من الخزنة، وممنوع أي تفصيلة عن عيلة صاحب الحساب أو فلوسه.",
    source: "pruned_prompt.ts (PRUNED_IDENTITY) + company_profile.ts (speakerBlock)",
    updated: CHECKED,
  },
];

/** Every static entry, in the order a match is rendered. */
export function staticReferenceEntries(profile: CompanyProfile = COMPANY_PROFILE): ReferenceEntry[] {
  return [...companyEntries(profile), ...BEHAVIOUR_ENTRIES];
}

export const REFERENCE_ENTRIES: ReferenceEntry[] = staticReferenceEntries();

/**
 * An account's own facts, as entries.
 *
 * The account memory is the source of these lines, not this file: this only puts them in the same
 * shape, so a turn that asks about the person's own work reaches them the same way it reaches the
 * company. An empty line is dropped rather than carried as a blank entry.
 */
export function accountEntries(
  items: ReadonlyArray<{ id: string; text: string; source?: string }>,
): ReferenceEntry[] {
  return items
    .filter((item) => typeof item?.text === "string" && item.text.trim().length > 0)
    .map((item) => ({
      id: `account.${item.id}`,
      kind: "account" as const,
      subject: "من حسابك",
      aliases: [],
      body: item.text.trim(),
      source: item.source ?? "account memory",
      updated: CHECKED,
    }));
}

/**
 * Words that carry no subject.
 *
 * A greeting, a question word and a pronoun all look like content to a matcher and mean nothing on
 * their own: «مين» on its own must not match every entry that mentions a person.
 */
const STOPWORDS = new Set([
  "من", "في", "علي", "عن", "مع", "الي", "انه", "ان", "او", "ثم", "قد", "كل", "بعض", "بعد",
  "قبل", "عند", "لدي", "هو", "هي", "هم", "انا", "انت", "انتي", "احنا", "ده", "دي", "دول", "هذا",
  "هذه", "اللي", "التي", "الذي", "ايه", "اي", "كيف", "ازاي", "امتي", "فين", "مين", "كام",
  "ليه", "لماذا", "هل", "يا", "بس", "كمان", "تاني", "قولي", "قوللي", "عايز", "عايزه", "ممكن",
  "لو", "سمحت", "من فضلك", "بليز", "please", "the", "a", "an", "of", "is", "are", "what", "who",
  "where", "when", "how", "about", "tell", "me", "you", "your", "and", "to", "in", "on", "for",
  // A greeting and a thank-you are not subjects. They are how a message opens, and none of them may
  // reach an entry on its own - «شكراً يا سولينا» is a person being polite, not a question about her.
  "مساء", "مساءو", "صباح", "صباحو", "خير", "نور", "فل", "ورد", "اهلا", "اهلين", "هلا", "مرحبا",
  "هاي", "هالو", "سلام", "عليكم", "ازيك", "ازيكم", "اخبارك", "حالك", "عامل", "عامله", "بخير",
  "الحمد", "لله", "شكرا", "متشكره", "تسلم", "تسلمي", "وحشتيني", "وحشني", "اشتقتلك", "بخيرك",
]);

/** Everything that is not a letter or a digit becomes a space, so punctuation never joins a word. */
function words(text: string): string[] {
  return String(text ?? "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

/** The same form the entries are written in: no article, no possessive, unified letters. */
function normalized(text: string): string {
  return normalizeArabicText(String(text ?? "").replace(/[^\p{L}\p{N}\s]+/gu, " ")).text.toLowerCase();
}

/**
 * The content words of a question.
 *
 * «يا» is an address, not a subject: «مساء الخير يا سولينا» is a greeting to her, and the word after
 * «يا» is the name of the person being greeted. Dropping it is what keeps a greeting from matching
 * the entry that names her.
 */
/**
 * The question with every «يا فلان» taken out.
 *
 * «يا» is an address, not a subject: the word after it names the person being spoken to. «مساء الخير
 * يا سولينا» is a greeting to her, and the entry that names her is not what the message is about.
 */
function addressed(question: string): string {
  return String(question ?? "").replace(/(?:^|\s)(?:يا|ي)\s+\S+/gu, " ");
}

export function contentWords(question: string): string[] {
  return words(normalized(addressed(question)))
    .filter((word) => !STOPWORDS.has(word) && word.length > 1);
}

export interface ReferenceMatch {
  entry: ReferenceEntry;
  score: number;
  /** What matched, so a wrong match can be argued with instead of guessed at. */
  hits: string[];
}

export interface ReferenceSearchOptions {
  /** Entries to search. Defaults to the static library; account entries are passed in by the caller. */
  entries?: readonly ReferenceEntry[];
  /** At most this many entries come back. Two is the default: a question is about one or two things. */
  limit?: number;
  /** Below this score an entry is not a match. One alias phrase is 4. */
  minScore?: number;
}

/**
 * The entries a question is about, best first.
 *
 * An alias phrase is worth 4 and a content word that appears in the entry is worth 1, so a question
 * reaches an entry by naming it, and a stray shared word does not reach one at all.
 */
export function searchReference(question: string, options: ReferenceSearchOptions = {}): ReferenceMatch[] {
  const entries = options.entries ?? REFERENCE_ENTRIES;
  const limit = Math.max(1, options.limit ?? 2);
  const minScore = options.minScore ?? 4;
  const questionText = normalized(addressed(question));
  const questionWords = contentWords(question);
  if (!questionText.trim()) return [];
  const matches: ReferenceMatch[] = [];
  for (const entry of entries) {
    const hits: string[] = [];
    let score = 0;
    for (const alias of entry.aliases) {
      const phrase = normalized(alias);
      if (phrase && questionText.includes(phrase)) {
        score += 4;
        hits.push(alias);
      }
    }
    const haystack = new Set(words(normalized(`${entry.subject} ${entry.aliases.join(" ")} ${entry.body}`)));
    for (const word of questionWords) {
      if (haystack.has(word)) {
        score += 1;
        hits.push(word);
      }
    }
    if (score >= minScore) matches.push({ entry, score, hits });
  }
  matches.sort((left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id));
  return matches.slice(0, limit);
}

/** What a turn is told when entries matched: the lines, and where each one came from. */
export function renderReferenceBlock(matches: ReadonlyArray<ReferenceMatch | ReferenceEntry>): string {
  const entries = matches.map((match) => ("entry" in match ? match.entry : match));
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => `- ${entry.subject}: ${entry.body} (المصدر: ${entry.source})`);
  return ["من المرجع، جاوب من السطور دي بس ومتزوّديش عليها:", ...lines].join("\n");
}

/**
 * The block a turn carries, or an empty string.
 *
 * Empty is the normal answer: a greeting, a thanks, a request to do something - none of them is about
 * a fact, so none of them pays for one. This is the whole point of the library, and it is why the
 * greeting case is a test rather than a hope.
 */
export function referenceBlockForTurn(question: string, options: ReferenceSearchOptions = {}): string {
  const text = String(question ?? "").trim();
  if (!text) return "";
  // A greeting gets a greeting. It is not a question about anything.
  if (readGreeting(text).isGreeting) return "";
  return renderReferenceBlock(searchReference(text, options));
}

/** What the tool answers when nothing in the library is about the question. */
export const REFERENCE_NOT_FOUND = "مفيش عندي حاجة في المرجع عن ده.";

export interface ReferenceAnswer {
  /** What the tool returns: the matching lines with their sources, or the sentence that says it has none. */
  text: string;
  /** The entries that matched, by id, so the turn and the log can name them. */
  ids: string[];
  matched: boolean;
}

/** The tool's own answer: the same lookup, plus the sentence that lets her say she does not know. */
export function referenceAnswer(question: string, options: ReferenceSearchOptions = {}): ReferenceAnswer {
  const matches = searchReference(question, options);
  if (matches.length === 0) return { text: REFERENCE_NOT_FOUND, ids: [], matched: false };
  return { text: renderReferenceBlock(matches), ids: matches.map((match) => match.entry.id), matched: true };
}

/**
 * The tool contract, one question in and the matching entries out.
 *
 * It is a question rather than a topic enum on purpose: the subjects are not a closed list any more -
 * a document, an account fact and a product are all entries - and an enum would be a second place
 * that has to be edited whenever the library grows.
 */
export const REFERENCE_LOOKUP_TOOL = {
  name: "reference.lookup",
  description:
    "المرجع: الشركة ومؤسسها وخدماتها ومنتجاتها ولينكاتها وإيميلاتها، وإزاي هي بتشتغل، واللي ممنوع تقوله. نادِها لما السؤال عن معلومة من دول، واقرأ اللي ترجع بس. متستعملهاش في تحية ولا في طلب شغل.",
  inputSchema: {
    type: "object",
    properties: {
      question: {
        type: "string",
        minLength: 2,
        maxLength: 300,
        description: "السؤال زي ما اتقال، من غير تعليمة ولا إعادة صياغة.",
      },
    },
    required: ["question"],
    additionalProperties: false,
  },
} as const;
