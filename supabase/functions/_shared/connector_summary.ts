/**
 * The content summary of a connector read, as its own bounded step.
 *
 * The composed answer names sender, subject and date, which is all the rows can say on their own. When
 * the person asks what the emails say, one model call reads the same records and nothing else, and its
 * answer is checked back against them before it is served: any name, number or quoted phrase in the
 * summary that is not in the records means the summary is dropped and the composed answer stands. A
 * summary is never worth a sentence the rows cannot support.
 */

export type ConnectorRecord = Record<string, string>;

const MACHINERY = /(?:الأداة|الأدوات|أداة|connector|composio|endpoint|provider|status\s*code|api\b|gmail\s*api|tool\s*result|json)/iu;

/** True when the request asks for what the messages say, not only for who sent them. */
export function connectorSummaryRequested(request: string): boolean {
  return /(?:لخص|لخّص|ملخص|تلخيص|summary|summari[sz]e|فقرة|ايه\s+مكتوب|إيه\s+مكتوب|محتوى|بيقولوا|بيقول\s+ايه|بتقول\s+ايه)/iu.test(request);
}

/** The one call's messages: the records are the only source, and the shape is fixed. */
export function buildConnectorSummaryMessages(request: string, records: ConnectorRecord[]): Array<{ role: "system" | "user"; content: string }> {
  const source = records.slice(0, 3).map((record, index) => {
    const lines = [
      `${index + 1}. من: ${record.sender ?? record.owner ?? "غير معروف"}`,
      record.title ? `الموضوع: ${record.title}` : "",
      record.date ? `التاريخ: ${record.date}` : "",
      record.content ? `النص: ${record.content.slice(0, 700)}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  }).join("\n\n");
  return [
    {
      role: "system",
      content: [
        "أنت تكتب ملخصًا قصيرًا لرسائل وصلت صاحب الحساب، من السطور المرسلة لك فقط.",
        "قواعد صارمة: ممنوع أن تضيف اسمًا أو رقمًا أو تاريخًا أو اقتباسًا غير موجود في السطور. ممنوع أن تخمّن ما لم يُكتب.",
        "ممنوع أن تذكر أداة أو خدمة أو واجهة أو أي كلام تقني عن كيفية وصول الرسائل؛ تكتب عن الرسائل نفسها فقط.",
        "لكل رسالة جملة واحدة تقول مضمونها. ثم سطر واحد أخير يربط بينها فقط لو كان فيها رابط حقيقي واضح؛ لو مفيش، اسكت ومتضيفش سطر.",
        "بالعامية المصرية، من غير مقدمات ومن غير عناوين، وبأقل عدد كلمات.",
      ].join("\n"),
    },
    {
      role: "user",
      content: `طلب صاحب الحساب: ${request}\n\nالرسائل:\n${source}`,
    },
  ];
}

/**
 * The check the summary has to pass: everything it asserts is in the records.
 *
 * Latin words of three letters or more, every digit run, and every «quoted» phrase must appear in the
 * records, and no machinery word may appear at all. A summary that fails is not corrected here; it is
 * dropped, and the composed answer is served instead.
 */
export function groundSummaryInRecords(summary: string, records: ConnectorRecord[]): { ok: boolean; reason?: string } {
  const text = (summary ?? "").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > 1500) return { ok: false, reason: "oversized" };
  if (MACHINERY.test(text)) return { ok: false, reason: "machinery_word" };
  const haystack = records.map((record) => Object.values(record).join(" ")).join(" \n ").toLocaleLowerCase("en");
  const latin = (text.match(/[A-Za-z][A-Za-z0-9._@-]{2,}/gu) ?? [])
    .map((word) => word.replace(/[.,;:!?)\]»"]+$/u, ""))
    .filter((word) => word.length >= 3);
  for (const word of latin) {
    if (!haystack.includes(word.toLocaleLowerCase("en"))) return { ok: false, reason: `unsupported_word:${word}` };
  }
  const numbers = text.match(/\d{2,}/gu) ?? [];
  for (const number of numbers) {
    if (!haystack.includes(number)) return { ok: false, reason: `unsupported_number:${number}` };
  }
  const quoted = [...text.matchAll(/[«"]([^»"]{3,60})[»"]/gu)].map((match) => match[1].trim());
  for (const phrase of quoted) {
    if (!haystack.includes(phrase.toLocaleLowerCase("en"))) return { ok: false, reason: `unsupported_quote:${phrase}` };
  }
  // Arabic cannot be matched word for word, so each sentence has to share one real word with the
  // records. A sentence about the National Bank shares nothing with three emails from noon, Telda and
  // github, and that is the shape invention takes here.
  // «وجيتهاب» is github with a conjunction in front of it, so the comparison strips the article and
  // the one-letter prefixes before it decides a sentence is about something the records never mention.
  const variants = (word: string): string[] => {
    const bare = word.replace(/^[وفبك]?(?:ال)?/u, "");
    return [word, word.replace(/^ال/u, ""), bare];
  };
  const recordWords = new Set(
    (haystack.match(/[\u0600-\u06FF]{3,}/gu) ?? []).flatMap(variants),
  );
  const sentences = text.split(/[.؟!\n]+/u).map((sentence) => sentence.trim()).filter(Boolean);
  for (const sentence of sentences) {
    // A sentence that already carries a checked anchor from the records (a Latin word, a number, a
    // quote) is grounded even when the name in it is transliterated: «وجيتهاب» is github written in
    // Arabic letters, and the merge in the same sentence is the proof it came from the record.
    const anchored = (sentence.match(/[A-Za-z][A-Za-z0-9._@-]{2,}|\d{2,}/gu) ?? [])
      .some((token) => haystack.includes(token.replace(/[.,;:!?)\]]+$/u, "").toLocaleLowerCase("en")));
    if (anchored) continue;
    const words = (sentence.match(/[\u0600-\u06FF]{3,}/gu) ?? []).flatMap(variants);
    if (words.length === 0) continue;
    if (!words.some((word) => recordWords.has(word))) {
      return { ok: false, reason: `unsupported_sentence:${sentence.slice(0, 40)}` };
    }
  }
  return { ok: true };
}
