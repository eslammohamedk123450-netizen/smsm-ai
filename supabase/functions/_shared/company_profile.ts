/**
 * The identity card the agent answers from.
 *
 * Every fact below is one editable value: change it here and every answer that mentions it changes,
 * because nothing else in the router writes these facts down. The answers are built from the values
 * rather than typed out again, so a correction can never leave two versions of the same fact.
 *
 * Product text is the company site's own wording, read from suly.cloud (souly.html for the app,
 * about.html for the company) and rafeeq.cloud for Rafeeq. `source` records where each line came
 * from so a stale line can be re-read instead of guessed at. Owner corrections override the site:
 * the studio is not a separate product any more, it is Solina itself.
 *
 * Provisional until the owner finishes correcting it: he is still sending material for سوميجا.
 */

export interface Product {
  /** The name as the owner writes it. */
  name: string;
  /** One line on what it actually does, in Egyptian Arabic, taken from the site. */
  what: string;
  /** Where the line came from. */
  source: string;
  /** How a person might name it in a question. */
  aliases: string[];
  /** True until the owner publishes material: the card carries the name and one line, nothing else. */
  unpublished?: boolean;
}

export interface CompanyProfile {
  agentName: string;
  /**
   * The trade name as the site and the mailbox domain write it. It is not prose: on 16 Dec a new
   * account asked «إيه هي سولي بالظبط؟» and got «Suly Technologies» in the middle of an Arabic
   * sentence. Latin letters belong in a link or a mail address, not in a sentence she says.
   */
  companyName: string;
  /** The name in a sentence. Every answer below uses this one. */
  companyNameAr: string;
  site: string;
  founded: number;
  founderName: string;
  /** What the company does, in the order the site lists it. */
  services: string[];
  products: Product[];
  emails: { info: string; sales: string; support: string };
}

export const COMPANY_PROFILE: CompanyProfile = {
  agentName: "سولينا",
  companyName: "Suly Technologies",
  companyNameAr: "سولي",
  site: "https://suly.cloud",
  founded: 2025,
  founderName: "إسلام محمد البدوي",
  services: ["تطوير المواقع", "تطبيقات الموبايل", "الذكاء الاصطناعي", "الحلول البرمجية", "التصميم", "الاستشارات التقنية"],
  products: [
    {
      name: "رفيق",
      what: "تطبيق رفيق للقرآن ومواقيت الصلاة، شغال من غير نت، وبيحفظ نسخة على الدرايف بتاعك إنت، ومش بياخد منك أي بيانات.",
      source: "suly.cloud",
      aliases: ["رفيق", "rafeeq"],
    },
    {
      name: "سولينا",
      // She is this one. The prayer-times description that used to sit here belonged to رفيق.
      what: "الوكيلة بتاعتك: مساعدة شخصية على تليجرام وعلى solina.suly.cloud.",
      source: "solina.suly.cloud",
      // «الاستوديو» still resolves to her: the studio was never a separate product, and the
      // identity test says so in its own words. Dropping the alias would leave that question with
      // no answer at all.
      aliases: ["سولينا", "solina", "souly", "سولي", "الاستوديو", "studio"],
    },
    {
      // The owner writes it "So mega"; no page and no store listing exists yet, so the card carries
      // only what he confirmed, and the rest waits for the material he is sending.
      name: "Somega",
      what: "تطبيق لقياس سرعة الإنترنت.",
      source: "owner (لا توجد صفحة على suly.cloud ولا إدراج في المتجر بعد)",
      aliases: ["سوميجا", "somega"],
      unpublished: true,
    },
    {
      name: "بوابة الذكاء الاصطناعي",
      what: "",
      source: "owner",
      aliases: ["بوابة الذكاء الاصطناعي", "البوابة", "ai gateway", "gateway"],
    },
  ],
  emails: { info: "info@suly.cloud", sales: "sales@suly.cloud", support: "support@suly.cloud" },
};

/** Who the person on the other side is, when the account belongs to the owner. */
export interface Speaker {
  isOwner: boolean;
  name?: string | null;
}

/**
 * What the agent IS: the person's own assistant. The company is what it knows, never its
 * self-description, because "I am the assistant of such-and-such company" makes it the company's
 * bot instead of the assistant of the person it is talking to.
 */
export function identityAnswer(profile: CompanyProfile = COMPANY_PROFILE): string {
  // Only reached when he asked who she is. The list of surfaces is not part of it: a friend asked
  // "who are you" does not answer with her address.
  return `أنا ${profile.agentName}، مساعدتك الشخصية.`;
}

/** "Whose assistant are you?" The company is named as who made it, never as who it belongs to. */
export function assistantAnswer(profile: CompanyProfile = COMPANY_PROFILE): string {
  return `أنا مساعدك إنت، مش بوت شركة بيرد عليك بالنيابة عنها. اتعملت في ${profile.companyNameAr}، لكن شغلتي إني أساعدك إنت في اللي تحتاجه.`;
}

/** Who made it, when that is the question. */
export function creatorAnswer(profile: CompanyProfile = COMPANY_PROFILE): string {
  // Two names, the form he asked to be shown as (montage test videos, 5 Dec: «اسلام محمد»), and the
  // same form companyAnswer already uses. The three-part name is a record, not an answer, and the
  // persona rules forbid reciting it; the first name alone was a guess no one made. This used to
  // carry the full name on the argument that shortening it "dropped the name he put in his product" -
  // the name he put there is the two-part one.
  // The year is gone from this sentence: «مؤسسها إسلام محمد، واتأسست سنة 2025» answered a question
  // about who made her with a date nobody asked for, on 16 Dec. The date has its own entry now.
  return `اتعملت في ${profile.companyNameAr}، والمؤسس ${firstTwoNamesOf(profile.founderName)}.`;
}

/**
 * The company, from the card.
 *
 * On 13 Dec «مين صاحب الشركة؟» got the three-part name back, then the services, the products and the
 * site in one paragraph: a card read aloud. His full name is a record, not an answer, and reciting it
 * is the one thing the persona rules forbid outright. The first name answers the question; anything
 * more is there when he asks for it.
 */
export function companyAnswer(profile: CompanyProfile = COMPANY_PROFILE): string {
  // Two names, not three: «إسلام محمد» identifies him, and the third name plus the services is the
  // card read aloud that this answer exists to avoid.
  // No year, and the name in Arabic. The question this answers is «إيه هي سولي؟»; the founding date
  // is a different question with its own answer, and reading it out here is what a card does.
  return `${profile.companyNameAr} شركة برمجيات، ومؤسسها ${firstTwoNamesOf(profile.founderName)}. لو عايز تعرف حاجة محددة عن خدماتها أو منتجاتها، اسألني عنها وأنا أقولها.`;
}

/** The site link, when it is asked for. */
export function siteAnswer(profile: CompanyProfile = COMPANY_PROFILE): string {
  return `الموقع: ${profile.site}`;
}

/** Every product with its line, for the prompt: the agent answers from these, not from guesses. */
export function productsBlock(profile: CompanyProfile = COMPANY_PROFILE): string {
  const lines = profile.products.map((product) =>
    product.unpublished
      ? `- ${product.name}: ${product.what} مش منشور لسه. متوصفش مميزات ولا سعر ولا توفّر ولا لينك ليه، ولو حد طلب تفاصيل قول إنه لسه مش منشور. (المصدر: ${product.source})`
      : product.what
      ? `- ${product.name}: ${product.what} (المصدر: ${product.source})`
      : `- ${product.name}: من منتجات الشركة، والتفاصيل الكاملة عنها لسه بتتجمع. (المصدر: ${product.source})`,
  );
  // The Arabic name, not the trade name: a prompt line is still a line she reads, and the Latin name
  // belongs in a link or a mailbox. productsBlock has no caller today; it was fixed anyway, so that
  // whoever wires it next does not bring the trade name back without noticing.
  return `منتجات ${profile.companyNameAr} ووظيفة كل واحد، من كلام الشركة نفسها. جاوب من السطور دي بس، ولو التفاصيل مش موجودة قول إنها لسه بتتجمع ومتخترعش:\n${lines.join("\n")}`;
}

/** The owner, when he asks about himself in his own account. */
export function ownerAnswer(profile: CompanyProfile = COMPANY_PROFILE, speaker: Speaker = { isOwner: false }): string | null {
  if (!speaker.isOwner) return null;
  // First name only. The triple name and the company are his record, not a sentence to recite.
  return `إنت ${firstNameOf(profile.founderName)}، وأنا مساعدك إنت هنا في شغلك.`;
}

/** The first name and nothing else: a person is called by one name, not by his record. */
function firstTwoNamesOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter((part) => part.length > 0);
  return parts.slice(0, 2).join(" ") || fullName.trim();
}

function firstNameOf(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return first || fullName.trim();
}

/** What the agent knows about the person it is talking to. */
export function speakerBlock(profile: CompanyProfile = COMPANY_PROFILE, speaker: Speaker = { isOwner: false }): string {
  if (!speaker.isOwner) return "";
  const first = firstNameOf(profile.founderName);
  // Two facts, and the two prohibitions that only make sense for THIS person. The general rules about
  // addressing someone live in the persona layer, which reaches every model call; these two cannot go
  // there, because the layer reaches every account and only the owner has a full name to withhold and
  // a first name that must not open a reply. Owner-only, so owner-only here.
  return `الشخص اللي بتكلمه هو صاحب الحساب ده، وده اسمه الأول: «${first}»، واسمه الكامل «${profile.founderName}» معلومة عندك عنه، مش حاجة تقراها عليه.
- نادِه بالاسم الأول لما يكون طبيعي، مرة واحدة، من غير لقب ومن غير اسم الشركة.
- ممنوع الاسم الكامل، وممنوع اسم الشركة أو المسمى الوظيفي معاه، وممنوع أي تفصيلة عن عيلته أو فلوسه أو هداياه.
- ممنوع «يا ${first}» في أول الرد: الاسم مش نداء، ومش فاتحة كلام.`;
}
