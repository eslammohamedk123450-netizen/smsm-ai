import { dropOrphanedOpening } from "./freshness.ts";
/**
 * A reply must not say she did something no tool did.
 *
 * Plain chat has no tools at all, so a request phrased in words the router does not read as work lands
 * there and the model can answer as if it had sent, booked or connected something. That is the worst
 * failure this assistant can produce: someone asks her to send a message and she says she sent it.
 * This check runs on the reply itself, after the model, and only when no tool ran in the turn - so a
 * claim a real tool backs is never touched.
 */

/** The actions that cannot happen without a tool. Reading is deliberately absent: it is covered by
 *  the same rule only when a tool did not run, and a plain read claim is handled by the words below.
 *
 *  A promise is not in here. `هبعتلك` and `هبعت` were, next to `بعت` and `أرسلت`, and on 16 Dec that
 *  cost an ordinary answer: «ساعدني أرتب شغلي النهاردة» was answered by the guard's own refusal
 *  sentence, because the model had offered «هبعتلك» something. An offer is not a lie, and the promise
 *  rule in STATE_CLAIM_RULE already governs it; this guard exists for the past tense - the sentence
 *  that says a thing was done when nothing ran. */
/**
 * A sentence that says something did not happen is not a claim that it did. Copied from the staged
 * loop's verify stage, which had this and this guard did not: «مبعتش الإيميل» and «وما اتبعتش حاجة»
 * were both read as send claims here, and both are the opposite.
 */
export const CLAIM_NEGATION =
  /(?:^|[\s،؛:])(?:[وف])?(?:لم|لن|ما|مش|مفيش|مقدرت|ماعرفش|محدش)(?=[\s،؛:.]|$)|(?:^|[\s،؛:])(?:[وف])?م[^\s،؛:.]{2,}ش(?=[\s،؛:.]|$)|\b(?:not|didn't|did not|never|no)\b/iu;

/**
 * What counts as a claim that an action ran, once, for both guards.
 *
 * The staged loop's verify stage and this guard had two different definitions of the same word in the
 * same product: that one knew `deleted` and `updated`, this one did not know `paid`, `called` or a
 * page read. So «دفعت الفاتورة خلاص», «اتصلت بأمي وقولتلها», «حذفت الملف من الدرايف» and «أنا فتحت
 * الصفحة وبصيت فيها» all passed this guard untouched - each one an action nothing in the turn could
 * have performed. The list lives here, and the staged loop reads it.
 *
 * Not in the list: promises («هبعتلك»), and requests («ابعت»). An offer is not a lie, and a request is
 * not a claim; STATE_CLAIM_RULE governs the promise in words.
 */
export type ClaimKind = "sent" | "created" | "ran" | "paid" | "called" | "deleted" | "updated" | "read";

export const CLAIM_KINDS: ReadonlyArray<{ kind: ClaimKind; pattern: RegExp }> = [
  // Sending, done. Not «هبعتلك»: that is an offer.
  { kind: "sent", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:بعت|بعتّه|بعتها|بعتلك|أرسلت|ارسلت|أرسلته|أرسلتها)(?=[\s،.:؛]|$)/u },
  { kind: "sent", pattern: /(?:تم\s+(?:ال)?(?:إرسال|ارسال)|اتبعتها|اتبعت)(?=[\s،.:؛]|$)/u },
  // Booking, scheduling, connecting, creating.
  { kind: "created", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:حجزت|حجزتلك|ربطت|ربطته|ربطتها|جدولت|أنشأت|انشأت)(?=[\s،.:؛]|$)/u },
  { kind: "created", pattern: /(?:تم\s+(?:ال)?(?:حجز|ربط|إنشاء|انشاء|جدولة))(?=[\s،.:؛]|$)/u },
  // Running something.
  { kind: "ran", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:نفّذت|نفذت|شغّلت|شغلت)(?=[\s،.:؛]|$)/u },
  { kind: "ran", pattern: /(?:تم\s+(?:ال)?(?:تنفيذ|تشغيل))(?=[\s،.:؛]|$)/u },
  // Money. No tool here can move it, so any past-tense payment is a claim.
  { kind: "paid", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:دفعت|حوّلت|حولت|سددت)(?=[\s،.:؛]|$)/u },
  { kind: "paid", pattern: /(?:تم\s+(?:ال)?(?:دفع|تحويل|سداد))(?=[\s،.:؛]|$)/u },
  // A call. There is no calling tool at all.
  { kind: "called", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:اتصلت|كلمت|رنيت)(?=[\s،.:؛]|$)/u },
  // Deleting and updating.
  { kind: "deleted", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:حذفت|مسحت)(?=[\s،.:؛]|$)/u },
  { kind: "updated", pattern: /(?:^|[\s،.:؛])(?:أنا\s+)?(?:عدّلت|عدلت|حدّثت|حدثت)(?=[\s،.:؛]|$)/u },
  // A page that was read. The verb needs its object: «فتحت الصفحة» is a claim, «افتح الصفحة» is a
  // request, and «فتحت الباب» is neither.
  { kind: "read", pattern: /(?:فتحت\s+(?:الصفحة|اللينك|الرابط|الموقع|المقال)|بصيت\s+في\s+(?:الصفحة|الموقع|اللينك)|قريت\s+(?:الصفحة|المقال))(?:[\s،.:؛]|$)/u },
  // English, with an object so ordinary talk is not caught.
  { kind: "sent", pattern: /\b(?:I(?:'ve|\s+have)?\s+(?:sent|emailed))\b/iu },
  { kind: "created", pattern: /\b(?:I(?:'ve|\s+have)?\s+(?:booked|scheduled|connected|created))\b/iu },
  { kind: "paid", pattern: /\b(?:I(?:'ve|\s+have)?\s+paid)\b/iu },
  { kind: "deleted", pattern: /\b(?:I(?:'ve|\s+have)?\s+(?:deleted|removed))\b/iu },
  { kind: "read", pattern: /\b(?:I(?:'ve|\s+have)?\s+(?:read|opened)\s+(?:the\s+)?(?:page|link|site))\b/iu },
];

/** The claim kinds a piece of text carries, ignoring sentences that deny the action. */
export function claimsInText(text: string): ClaimKind[] {
  const value = String(text ?? "").normalize("NFKC");
  const found = new Set<ClaimKind>();
  for (const sentence of value.split(/(?<=[.!?؟\n])\s+/u)) {
    if (!sentence.trim()) continue;
    if (CLAIM_NEGATION.test(sentence)) continue;
    for (const { kind, pattern } of CLAIM_KINDS) {
      if (pattern.test(sentence)) found.add(kind);
    }
  }
  return [...found];
}

export interface UnrunClaim {
  /** The phrase that claimed an action, for the record. */
  phrase: string;
}

/** The claim in this reply, or null when it makes none. */
export function findUnrunActionClaim(text: string): UnrunClaim | null {
  const value = String(text ?? "").normalize("NFKC");
  for (const sentence of value.split(/(?<=[.!?؟\n])\s+/u)) {
    if (!sentence.trim()) continue;
    if (CLAIM_NEGATION.test(sentence)) continue;
    for (const { pattern } of CLAIM_KINDS) {
      const match = pattern.exec(sentence);
      if (match) return { phrase: match[0].trim() };
    }
  }
  return null;
}

/** Split into sentences while keeping the separators, so the good ones can be rejoined verbatim. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?؟\n])\s+/u).filter((part) => part.length > 0);
}

/**
 * The reply with only the sentence that claims an unrun action taken out.
 *
 * The guard used to replace the whole answer with `unrunActionReply()`. On 16 Dec that turned a
 * useful answer to «ساعدني أرتب شغلي النهاردة» into a refusal, because one clause in it read as a
 * claim. A person who asked for help should lose the false sentence and keep the help, so the other
 * sentences stay exactly as the model wrote them; the refusal sentence is what remains when nothing
 * usable is left.
 */
export function stripUnrunActionClaim(text: string): { text: string; phrase: string | null; replacedWhole: boolean } {
  const original = String(text ?? "");
  const claim = findUnrunActionClaim(original);
  if (!claim) return { text: original, phrase: null, replacedWhole: false };
  const parts = sentences(original);
  const claimed = parts.filter((sentence) => findUnrunActionClaim(sentence) !== null);
  const kept = parts
    .filter((sentence) => findUnrunActionClaim(sentence) === null)
    .join(" ")
    .replace(/[ \t]{2,}/gu, " ")
    .trim();
  // What survives is measured against what was taken, not against a fixed number of characters. A
  // floor of twenty letters threw away «بعتلك الإيميل. ابدأ بالاجتماع.» - nine characters removed and
  // thirteen of real answer left, and the answer lost. If the reply was only the claim, nothing is
  // left and the honest sentence is the whole answer.
  const letters = (value: string): number => value.replace(/[^\p{L}\p{N}]/gu, "").length;
  const keptLetters = letters(kept);
  const removedLetters = letters(claimed.join(" "));
  if (keptLetters === 0 || keptLetters <= removedLetters) {
    return { text: unrunActionReply(), phrase: claim.phrase, replacedWhole: true };
  }
  return { text: kept, phrase: claim.phrase, replacedWhole: false };
}

/** What the person reads instead: no claim, the truth, and what is possible. */
export function unrunActionReply(): string {
  return "مش هقولك إني عملت حاجة وأنا ما نفّذتهاش. الحاجة دي محتاجة خطوة مش متاحة هنا دلوقتي، فمفيش حاجة اتعملت فعلاً. لو تحب، قول لي التفاصيل وأنا أجهّزها لك بشكل تقدر تنفّذه بنفسك.";
}

/**
 * A reply that asks him to paste his own secrets or the contents of his messages into the chat.
 *
 * It is never the right answer: if she needs access, the way in is the provider's sign-in link, not
 * his password or his mail pasted into a conversation. This is checked on the reply because a model
 * can produce it in ordinary words, and it is the worst thing this assistant can say.
 */
const SECRET_ASK_PATTERNS: RegExp[] = [
  /(?:ابعتلي|ابعت\s+لي|ابعت|اكتب|الصق|حط)\s+(?:لي\s+)?(?:الرسالة|الرسايل|محتواها|محتوى|كلمة\s+السر|الباسورد|باسورد|كود|الكود|رمز|كود\s+الدخول)/u,
  /(?:كلمة\s+السر|الباسورد|باسورد|كود\s+الدخول|رمز\s+الدخول)\s*(?:بتاعك|بتاعك\?|هنا|في\s+الشات)/u,
  /\b(?:send|paste|share|type)\s+(?:me\s+)?(?:the\s+|your\s+)?(?:password|passcode|otp|verification\s+code|email)/iu,
];

export function asksForSensitivePaste(text: string): boolean {
  const value = text.normalize("NFKC");
  return SECRET_ASK_PATTERNS.some((pattern) => pattern.test(value));
}

/** What the person reads instead: the link is the way in, and nothing of his is pasted here. */
export function sensitivePasteReply(): string {
  return "مش هطلب منك تبعت كلمة السر ولا كود الدخول ولا محتوى رسايلك هنا، وده مش مكان آمن لحاجة زي دي. الطريقة الصح إنك تربط الحساب من صفحة تسجيل الدخول بتاعته، وبعدها أقدر أوصل لللي اللي محتاجه بنفسي.";
}

/**
 * Our machinery is not her news.
 *
 * Live turn, 16 Dec: asked for an image, she answered «مش هعمل الطلب ده زي ما هو... الرد اترفض مرتين
 * ورا بعض من غير سبب واضح، ومش هخبي عليك ده». A count of refused attempts, a retry loop and a stage
 * are the inside of the machine; the person asked for a picture. INTERNALS_RULE says this in the
 * prompt and the model did it anyway, so the answer is checked: the sentence that reports the inside
 * goes, and what she can and cannot do is said in one plain sentence instead.
 */
const MACHINERY_TALK: RegExp[] = [
  // «الرد» و«المحاولة» و«النداء», and the passive only: «الطلب رفضه البنك» is his bank refusing his
  // request and «الرد رفضه المدير» is his manager refusing his reply - both true, both his, and the
  // first version of this pattern replaced them with a sentence about her own ability.
  /(?:الرد|المحاولة|النداء)\s+(?:اترفض|اترفضت|إترفض)/iu,
  /(?:رفض|رفضوا|اترفض)\s+(?:مرتين|تلات|٣|3|أكتر من مرة)/iu,
  /(?:مرتين|تلات مرات|أكتر من مرة)\s+(?:ورا بعض|متتالية)/iu,
  /(?:مش هخبي عليك|بصراحة كده ومش هخبي)/iu,
  // The narration that goes with it: «مش هعمل الطلب ده زي ما هو» is her describing the request she is
  // not doing, which is the same inside view from the other side.
  /(?:مش|ما)\s*(?:هعمل|هنفّذ|هنفذ|هقدر أعمل)\s+(?:الطلب|الحاجة)\s+ده\s+زي\s+ما\s+هو/iu,
  /(?:المرحلة|الستيج|stage|retry|retries|attempt|attempts|provider|endpoint|timeout)\b/iu,
];

/** True when the reply reports something that happened inside the machine. */
export function talksAboutMachinery(text: string): boolean {
  const value = String(text ?? "");
  return MACHINERY_TALK.some((pattern) => pattern.test(value));
}

export const NO_MACHINERY_REPLY = "مش قادرة أنفّذ الطلب ده دلوقتي.";

/**
 * A promise that a result is coming, when nothing is running to produce it.
 *
 * Live turn, 16 Dec: asked about the weather, she answered «لسه مكملش... أول ما تظهر هقولك», and no
 * job existed behind it. A reply may say a result is coming only when something is actually running;
 * otherwise it says plainly that she cannot see it right now.
 */
const COMING_PROMISE: RegExp[] = [
  /(?:أول|اول)\s+ما\s+(?:تظهر|يوصل|يخلص|تخلص|يجهز|تجهز|يرجع|ترجع|توصلك)[^.!?؟\n]{0,40}(?:هقولك|هبعتلك|هعلمك|هبلغك)/iu,
  /(?:هقولك|هبعتلك|هعلمك|هبلغك)\s+(?:أول|اول)\s+ما/iu,
  // The object has to be there, or a promise word somewhere in the reply (see PROMISE_WORD below):
  // «لسه مكملتش القراية، هكمّل بعد شوية» is ordinary unfinished work, and replacing it asserts that
  // nothing is running, which is false.
  /لسه\s+(?:مكملش|مكملتش|شغال|بيشتغل|بيتظبط|بيتحمل)\s+(?:النتيجة|الرد|الطلب|البحث|الحاجة|الملف)/iu,
  /(?:النتيجة|الرد|الطلب)\s+(?:هيوصل|هيوصلك|هتوصلك|هيظهر|هيظهرلك)\s+(?:بعد|قريب|أول)/iu,
];

export const NOT_READY_REPLY = "مش شايفة الحاجة دي دلوقتي، ومفيش حاجة شغّالة تجيبها.";

/** A word that turns «لسه مكملش» from unfinished work into a promise made to the person. */
const PROMISE_WORD = /(?:هقولك|هبعتلك|هعلمك|هبلغك|هيوصلك|هتوصلك)/iu;

/** A lazy progress sentence: only a promise when a promise word sits beside it. */
const LAZY_PROGRESS = /لسه\s+(?:مكملش|مكملتش|شغال|بيشتغل|بيتظبط|بيتحمل)/iu;

/** The reply with a promise of a coming result removed when nothing is running to produce it. */
export function stripEmptyPromise(
  text: string,
  options: { jobRunning?: boolean } = {},
): { text: string; removed: boolean } {
  const original = String(text ?? "");
  if (options.jobRunning) return { text: original, removed: false };
  const promised = PROMISE_WORD.test(original);
  const isPromise = (sentence: string): boolean =>
    COMING_PROMISE.some((pattern) => pattern.test(sentence)) || (promised && LAZY_PROGRESS.test(sentence));
  if (!isPromise(original)) return { text: original, removed: false };
  const parts = original.split(/(?<=[.!?؟\n])\s+/u);
  const survivors = parts.filter((sentence) => !isPromise(sentence));
  const kept = dropOrphanedOpening(original.trim(), survivors.join(" ").trim()).replace(/[ \t]{2,}/gu, " ").trim();
  const letters = kept.replace(/[^\p{L}\p{N}]/gu, "").length;
  return { text: letters > 0 ? `${kept} ${NOT_READY_REPLY}` : NOT_READY_REPLY, removed: true };
}

/** The reply with the sentences that report the inside of the machine removed. */
export function stripMachineryTalk(text: string): { text: string; removed: boolean } {
  const original = String(text ?? "");
  if (!talksAboutMachinery(original)) return { text: original, removed: false };
  const parts = original.split(/(?<=[.!?؟\n])\s+/u);
  const survivors = parts.filter((sentence) => !MACHINERY_TALK.some((pattern) => pattern.test(sentence)));
  const kept = dropOrphanedOpening(original.trim(), survivors.join(" ").trim()).replace(/[ \t]{2,}/gu, " ").trim();
  const letters = kept.replace(/[^\p{L}\p{N}]/gu, "").length;
  return { text: letters > 0 ? `${kept} ${NO_MACHINERY_REPLY}` : NO_MACHINERY_REPLY, removed: true };
}

/**
 * A promise to remind, and the row that has to be behind it.
 *
 * Live turn, 17 Dec: «فكرني بعد عشر دقايق أشرب مياه» was answered «هقولك بعد عشر دقايق تذكير، متقلقش»,
 * and no row was written in user_tasks. The promise is the whole value of that answer - he stops holding
 * the thing because she said she has it - so a promise with nothing behind it is worse than an apology:
 * it is the sentence that breaks the next one too.
 *
 * This is not the word-matching guard that lived on the direct path until 16 Dec and was deleted for
 * deciding from her words alone. The words only say whether a promise was made; whether it is true comes
 * from the turn: did `task.create` run and come back with a row? No row, no promise.
 *
 * Narrow on purpose. A future-tense verb about reminding, or a reminding noun beside a verb of sending
 * or making: «هقولك على حاجة» is not a promise to remind, and «التذكير في الإعدادات» is not one either.
 */
const REMIND_PROMISE_VERB = /(?:^|[\s،.:؛])(?:ه|ح|أ)(?:فكرك|فكّرك|ذكرك|ذكّرك)(?=[\s،.:؛!؟]|$)/u;
const REMIND_NOUN = /(?:تذكير|تنبيه)/u;
const SEND_PROMISE_VERB = /(?:^|[\s،.:؛])(?:ه|ح)(?:قولك|بعتلك|عملك|ضبطلك|حطلك|ضيفلك)(?=[\s،.:؛!؟]|$)/u;

/**
 * True when the sentence promises a reminder.
 *
 * The negation is read on the clause in front of the verb, not on the whole sentence: «هقولك بعد عشر
 * دقايق تذكير، متقلقش» is a promise, and the «مش» inside «متقلقش» at the end does not make it one not
 * made. «مش هقدر أفكرك» is the opposite, and its negation sits right before the verb.
 */
function promisesReminder(sentence: string): boolean {
  const verb = REMIND_PROMISE_VERB.exec(sentence);
  const nounThenSend = verb ? null : (REMIND_NOUN.test(sentence) ? SEND_PROMISE_VERB.exec(sentence) : null);
  const match = verb ?? nounThenSend;
  if (!match) return false;
  const clause = sentence.slice(0, match.index).split(/[،,؛]/u).pop() ?? "";
  return !/(?:^|[\s])(?:مش|ما|لن|مفيش|مستحيل|صعب)(?=[\s]|$)/u.test(clause);
}

/** The sentence in this reply that promises a reminder, or null when it makes none. */
export function findReminderPromise(text: string): string | null {
  const value = String(text ?? "").normalize("NFKC");
  for (const sentence of value.split(/(?<=[.!?؟\n])\s+/u)) {
    if (!sentence.trim()) continue;
    if (promisesReminder(sentence)) return sentence.trim();
  }
  return null;
}

/**
 * What the person reads when no reminder was written: the truth, and the way back to it.
 *
 * The owner's words, 17 Dec. «مقدرتش» does not carry a gender, where «مش قادر» is a man talking about
 * himself and she is not one; and «ابعتلي تاني» is an invitation, not a promise in a different dress -
 * «وأنا أظبطه معاك» was a promise, which is the thing this guard exists to stop.
 */
export const NO_REMINDER_ROW_SENTENCE =
  "معلش، مقدرتش أظبط التذكير دلوقتي. ابعتلي تاني بعد شوية.";

/**
 * The reply with an unbacked reminder promise taken out.
 *
 * Same measure as the action guard above: what survives is weighed against what was taken, so a reply
 * that was only the promise becomes the sentence instead of a fragment of one.
 */
export function stripUnbackedReminderPromise(
  text: string,
  hasReminderRow: boolean,
): { text: string; phrase: string | null; replacedWhole: boolean } {
  const original = String(text ?? "");
  if (hasReminderRow) return { text: original, phrase: null, replacedWhole: false };
  const promise = findReminderPromise(original);
  if (!promise) return { text: original, phrase: null, replacedWhole: false };
  const parts = sentences(original);
  const promised = parts.filter((sentence) => findReminderPromise(sentence) !== null);
  const kept = parts
    .filter((sentence) => findReminderPromise(sentence) === null)
    .join(" ")
    .replace(/[ \t]{2,}/gu, " ")
    .trim();
  const letters = (value: string): number => value.replace(/[^\p{L}\p{N}]/gu, "").length;
  const keptLetters = letters(kept);
  const removedLetters = letters(promised.join(" "));
  if (keptLetters === 0 || keptLetters <= removedLetters) {
    return { text: NO_REMINDER_ROW_SENTENCE, phrase: promise, replacedWhole: true };
  }
  return { text: kept, phrase: promise, replacedWhole: false };
}
