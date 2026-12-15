/**
 * She does not introduce herself unless she is asked.
 *
 * A prompt rule is not a guarantee. On 13 Dec he asked her something ordinary and got
 * «سولينا هو المساعد اللي بتتكلموا على تليجرام وموقع وتطبيق» - an introduction he did not ask for, and
 * a list of where she lives. He called it nonsense, and he was right: a friend does not re-introduce
 * herself every time you ask her a question.
 *
 * So this guard runs at the exit, on every door, and removes two things only:
 * - an opening sentence that introduces her or says her name;
 * - a sentence that lists her surfaces (Telegram, the site, the app) when he did not ask.
 *
 * It stays narrow on purpose: nothing else is touched, no answer is shortened beyond those sentences,
 * and when he does ask who she is, the guard does nothing at all.
 */

/** Questions that genuinely ask about her, where an introduction is the answer. */
const ASKS_ABOUT_HER =
  /(انتي مين|إنتي مين|انتى مين|مين إنتي|مين انتي|انت مين|إنت مين|مين انت|مين إنت|انت ايه|إنت إيه|اسمك ايه|اسمك إيه|اسمك اي|مين سولينا|سولينا مين|بتشتغلي فين|بتشتغل فين|انتي ايه|إنتي إيه|عرفيني بنفسك|عرف بنفسك|مين اللي عملك|مين طورك)/u;

/** An opening that performs an identity instead of answering. */
const SELF_INTRODUCTION = /^\s*(أنا|انا)\s+(سولينا|سولي)(?![\p{L}])/u;

/**
 * A sentence that is nothing but the introduction.
 *
 * The guard used to drop any opening that began with «أنا سولينا», which also took «أنا سولينا، ومش
 * هسيبك» - warmth he asked for, removed by us after she wrote it. What it removes now is a sentence
 * that carries the name and a pleasantry and nothing else.
 */
const BARE_INTRODUCTION =
  /^\s*(?:أنا|انا)\s+(?:سولينا|سولي)(?:[\s،,]+(?:مساعد(?:تك|ك|ة)?(?:\s+(?:الذكية|الذكي|الشخصية))?|تحت أمرك|معاك|هنا|جاهزة|جاهز|في الشغل والكتابة والبرمجة والأسئلة|Suly))*\s*[.!؟?]*\s*$/u;

/** Sentences that announce where she lives rather than answering. */
const SURFACES_LIST = /(تليجرام\s+و(الموقع|موقع|التطبيق))|((الموقع|التطبيق)\s+و(تليجرام|التطبيق|الموقع))|على\s+تليجرام\s+و|بتكلمه\s+على|بتتكلموا\s+على/u;

/** His own question, so the guard can tell "asked" from "not asked". */
function asksAboutHer(userText: string): boolean {
  return ASKS_ABOUT_HER.test(userText);
}

/**
 * Split into sentences, keeping the separators out of the result.
 *
 * A comma also ends a candidate sentence, but only when what follows it is a self-introduction. The
 * plain rule - every comma ends a sentence - broke warmth: «أنا سولينا، ومش هسيبك لحد ما نخلص» is one
 * thought, and splitting it there turned its first half into a bare introduction and deleted it. What
 * has to end a sentence is the boundary he actually hit: «أهلاً بيك، أنا سولينا مساعدتك الذكية» is two
 * things said in a row, a greeting and an introduction, and the guard only ever saw the first.
 */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!؟?\n])\s+|(?<=[،,])\s*(?=(?:أنا|انا)\s+(?:سولينا|سولي)(?![\p{L}]))/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Remove an unsolicited self-introduction and any unsolicited list of surfaces.
 *
 * Only sentences that match the two narrow shapes above are dropped. A sentence that mentions Telegram
 * because he asked about Telegram is not a surface list, and it survives - the test is whether he
 * asked about her, not whether the words appear.
 */
export function stripUnsolicitedIdentity(reply: string, userText: string): string {
  if (!reply) return reply;
  if (asksAboutHer(userText)) return reply;

  const sentences = sentencesOf(reply);
  if (sentences.length === 0) return reply;

  const kept: string[] = [];
  for (let index = 0; index < sentences.length; index += 1) {
    const sentence = sentences[index];
    // The opening sentence is the only one treated as an introduction; later sentences are judged
    // only for a surface list, so an answer that later says "التفاصيل على الموقع" is not touched
    // unless it is naming where SHE lives.
    // Any sentence that opens by introducing her counts, not only the first one: after the comma
    // split above, «أهلاً بيك» is kept and the introduction behind it is the sentence under test.
    // BARE_INTRODUCTION is what keeps warmth alive - a sentence that goes on to say something
    // («ومش هسيبك») is not an introduction.
    const introduces = SELF_INTRODUCTION.test(sentence) && BARE_INTRODUCTION.test(sentence);
    const namesSurfaces = SURFACES_LIST.test(sentence);
    if (introduces || namesSurfaces) continue;
    kept.push(sentence);
  }

  // A guard never empties an answer: if everything matched, the reply was nothing but an
  // introduction, and the caller replaces it rather than sending nothing.
  // The comma that joined the removed sentence to the one before it is not punctuation the person
  // should receive: «أهلاً بيك،» is a dangling comma once the introduction behind it is gone.
  return kept.join(" ").replace(/[،,]\s*$/u, "").trim();
}

/** True when the reply still opens by introducing her. Used by the tests and by the caller's log. */
export function opensWithSelfIntroduction(reply: string): boolean {
  const sentences = sentencesOf(reply);
  return sentences.length > 0 && SELF_INTRODUCTION.test(sentences[0]) && BARE_INTRODUCTION.test(sentences[0]);
}
