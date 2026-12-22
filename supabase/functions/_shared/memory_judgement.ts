// The judgement, in one place.
//
// Every surface that writes a memory asks the same question - what did this turn teach the account -
// and there is exactly one answer for it. It started on the direct path and the router kept a second
// writer: a word rule (distillTurnMemory) deciding the same question with patterns. Two owners of one
// decision is how a shape slips past a second door: on 15 Dec «خلي بالك من دلوقتي إنت ترد عليّ بالعامية
// المصرية دايماً» was stored as a preference about him, and an instruction to her is not a fact about
// him. The model decides here, once, and the writer carries out what it marked.
//
// Nothing here may fail a turn. A judgement that throws is a turn without a memory: the caller has
// already delivered the answer, and this file never throws and never returns anything to act on.

import { factKey, rememberAccountMemory, restatesTheTurn } from "./account_memory.ts";
import { settleStampedMemory } from "./memory_stamp.ts";
import { transcriptOnly } from "./transcription.ts";

/** One line of why something failed, for the log. Never thrown, never shown to him. */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return String(error ?? "unknown").slice(0, 300);
}

/** The fetch this module drives: the path's own, so a test never reaches the network. */
export type JudgementFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The store the account's writer speaks. Passed through, never inspected here. */
export type JudgementStore = unknown;

export type MemoryKindName = "fact" | "preference" | "event" | "task" | "note";

export interface ExtractedMemory {
  content: string;
  kind: MemoryKindName;
  importance: number;
  /**
   * The row's identity: subject and attribute, never the value.
   *
   * One fact is one row, and a corrected value is the same row. On 15 Dec one statement of a sister,
   * her city and her taste became three rows and then a fourth; with the key built from subject and
   * attribute only, «أخته منة تسكن في إسكندرية» and a later «أخته منة ساكنة في القاهرة» land on the
   * same row and the newer one wins, because the store upserts on this key.
   */
  key?: string | null;
  /** What the fact is about, in the model's words, and the fixed category it maps to. */
  subject?: string;
  attribute?: string;
  category?: string | null;
  /**
   * The sentence of his message this fact was read from, copied verbatim - and the row's citation.
   *
   * One field, one check: the sentence has to be in his message (see citedSpanExists), and it is
   * stored with the row so anyone can read later whether the fact was about him. It replaces a pair of
   * fields - the span and the words that tied it to him - whose containment test accepted any two
   * characters and dropped a true fact whose attribution was not inside its span.
   */
  span?: string;
}

/** The one instruction the extraction call carries. Not her prompt: a separate, internal question. */
export const MEMORY_EXTRACTION_SYSTEM = `اقري رسالة صاحب الحساب وردّ سولينا عليها، واكتبي الحاجات اللي تخصه هو وتستاهل تفتكريها في محادثة تانية: حقيقة عنه، تفضيل، خطة، شخص مهم، تاريخ، همّ أو قلق، حاجة بيكرهها.
مش كل دور فيه حاجة تستاهل: التحية، والسؤال اللي مالهوش حاجة عنه، والأمر اللي مفيهوش كلام عنه، دول بياخدوا [] وخلاص.
ولو رسالته أمر أو طلب منك تعملي حاجة - زي «شوفي كده» أو «ابعتيللي» - ده مش حقيقة عنه، متكتبيش منه حاجة عن صاحب الحساب. والاستثناء الضيق الوحيد: الأمر اللي بيطلب منك تحفظي حاجة صريحًا - «احفظ ده»، «افتكري»، «سجّلي»، «خلي بالك من» - اكتبي الحقيقة اللي جوّاه، مش الأمر نفسه: «احفظ ده: أنا مؤسس سولي» معناها الحقيقة «هو مؤسس سولي». والأمر اللي مش بيطلب حفظ ومافيهوش حاجة عن نفسه - زي «ابعتيللي الإيميل» - يفضل [] زي ما هو.
والتعليمات اللي بتقولك إنت تتكلمي إزاي أو تتصرفي إزاي - اللغة، الأسلوب، الطول، إمتى تردي، تنادي عليه بإيه، تفتكري إيه - دي تعليمات ليكي إنت، مش حقيقة عنه، ومكانهاش في ذاكرته. «خلي بالك من دلوقتي إنت ترد عليّ بالعامية المصرية دايماً» تعليم ليكي إنت، مش تفضيل عنه، حتى لو اتكتب بصيغة «يفضل». اللي يتكتب هو اللي بيقول هو مين أو بيحب إيه أو بيعمل إيه في حياته هو - زي «أنا بحب القهوة التركي».
وكل حاجة تكتبيها حدّدي موضوعها وخاصيتها: "subject" هو اللي الحاجة عنه (زي «أخته منة»)، و"attribute" هي الخاصية (زي «المدينة» أو «الشغل» أو «الاسم»). نفس الموضوع ونفس الخاصية معناها نفس الحاجة، حتى لو القيمة اتغيرت: «أخته منة تسكن في إسكندرية» و«أخته منة ساكنة في القاهرة» ليهم نفس subject ونفس attribute. ولو الخاصية مش من اللي فوق (زي الخوف أو الوعد أو اسم حيوان أو الدين أو ميعاد)، اكتبها كلمة واحدة ثابتة واستخدمها هي نفسها كل مرة تحكي فيها عن نفس الحاجة.
وكل حاجة تكتبيها لازم يكون معاها "span": الكلام اللي في رسالته هو اللي الحاجة دي طلعت منه، منقول حرف بحرف زي ما هو مكتوب في الرسالة، من غير ما تغيّري ولا كلمة ولا تضيفي حرف ولا تشيلي حرف. مثال: لو قال «أنا ساكن في طنطة وبشتغل مهندس» وكتبتي «يسكن في طنطة»، يبقى الـspan بتاعها «ساكن في طنطة»، ولو كتبتي «يعمل مهندساً» يبقى الـspan بتاعها «بشتغل مهندس». ولو مش قادرة تنقلي الكلام حرف بحرف من رسالته، يبقى الحاجة دي مش في رسالته ومتكتبيهاش.
وكل حاجة تكتبيها حدّدي about بتاعها: "him" لو الحاجة عنه هو، و"her" لو هي تعليم ليكي إنت. وأي حاجة about بتاعها "her" متكتبيهاش خالص.
ولو رسالته سؤال ومفيش جوّاه حاجة عن نفسه - زي «أنا ساكن فين؟» وهو لسه مقالش مكانه - سيبيها []. إنما لو قال حاجة عن نفسه وهو بيسأل - زي «مش فاكرة إني بحب القهوة السادة؟» - اكتبي الحاجة اللي قالها هو، مش السؤال.
اكتبي JSON بس، من غير أي كلام تاني، بالشكل ده:
{"memories":[{"content":"جملة قصيرة بصيغة الغائب عن صاحب الحساب","kind":"fact|preference|event|note","importance":1,"about":"him","subject":"اللي الحاجة عنه","attribute":"الخاصية","span":"الجملة اللي في رسالته اللي الحاجة دي اتقالت فيها، منقولة حرف بحرف"}]}
حاجة واحدة في سطر واحد: لو نفس الحاجة اتقسمت على أكتر من سطر، اكتبيها مرة واحدة بس.
واكتبي "content" بلغة كلامه هو: لو رسالته عربي، الجملة عربي، ومتكتبيش جملة إنجليزية في ذاكرة حساب بيتكلم عربي.
importance من 1 لـ 5: 5 لحاجة عن هويته (اسمه، شغله، سكنه)، و3 لتفضيل أو خطة، و1 لتفصيلة عابرة. أقصى حاجة ٣ عناصر. ولو مفيش حاجة تستاهل، اكتبي {"memories":[]}.`;

const EXTRACTION_MAX_TOKENS = 400;

/** Arabic letters, so a sentence in his language can be told from one in the model's. */
const ARABIC_LETTER = /[\u0621-\u064A]/;

/**
 * A net, not the fix.
 *
 * The fix is the instruction: MEMORY_EXTRACTION_SYSTEM says to write the fact in his language, and
 * that is the reason an Arabic account gets Arabic memories. This catches a judgement that ignored
 * its instruction. It is not the reason the instruction holds, and it must not be presented as one -
 * a net that is called a fix means nobody ever asks why the thing it catches keeps happening.
 *
 * It is counted, and the count is the signal. Measured live on 15 Dec: one turn «فكريني بعد عشر دقايق
 * أشرب مياه» left «Set a reminder for the user in 10 minutes to drink water». A handful of these in a
 * hundred turns means the instruction is working and the net is doing its job. A flood means the
 * model cannot follow the instruction, and the answer to that is a different model or a different
 * instruction, never a tighter net.
 */
function speaksHisLanguage(content: string, message: string): boolean {
  if (!ARABIC_LETTER.test(String(message ?? ""))) return true;
  return ARABIC_LETTER.test(String(content ?? ""));
}

// The marker is defined at the boundary that creates it, in _shared/transcription.ts, so there is one
// string and no second copy here to drift from it. A stored fact is his words, not the envelope.

// Two rules were deleted here on 16 Dec, on the owner's instruction: a length floor and a split of one
// sentence on «و». Both decided a semantic question by matching words, and the rule is that a decision
// is made on a fact that exists, not on a match. What replaced them is the row's identity: a memory
// with no subject and no attribute has no key, so it cannot be placed in the store at all - a fact
// about the row rather than a rule about how he speaks. Whether a sentence holds one fact or two is
// the judgement's reading, and the count of how often it reads it wrong is the measurement, not a
// splitter in code. Measured over his last 14 real messages on 16 Dec, the splitter changed no
// outcome: the one message carrying two facts already came back from the model as two memories.

/**
 * The relative-time veto, kept until the resolver exists - and it is the one rule here still matching
 * words, so it is counted rather than trusted.
 *
 * Measured on 16 Dec over his last 14 real messages: with the veto deleted, the first message that
 * changed was «فكريني بعد دقيقتين أشرب مياه», which would have stored «يريد شرب الماء بعد دقيقتين» as a
 * fact about him - the same shape as «خطته أن يتصل بوالدته بعد أربع دقائق», a reminder wearing a
 * memory's clothes, read back to him as something she remembers about his life. The identity rule does
 * not stop it: the model gives it subject «شرب الماء» and attribute «الوقت», so the row has a key.
 *
 * It comes out when a relative time in his words is resolved to a date before anything is stored, and
 * not before, because the only thing it catches today is the only thing that would then get through.
 */
const RELATIVE_TIME =
  /(بعد\s+(?:\S+\s+)?(?:لحظة|لحظتين|شوية|ثانية|ثواني|دقيقة|دقائق|دقايق|دقيقتين|ساعة|ساعتين|ساعات|يوم|يومين)|بكرة|بعدين|حالاً)/;

/** A message that asks her to remind him of something is a request, and a reminder is not a fact. */
const REMINDER_REQUEST = /(فكريني|فكّريني|افتكريني|نبهيني|نبّهيني|ذكريني|ذكّريني|افتكر\s+إن|خليكي\s+فاكرة)/;

function isTheReminderItself(content: string, message: string): boolean {
  if (!REMINDER_REQUEST.test(String(message ?? ""))) return false;
  // The reminder is what he asked her to do, so a fact carrying a relative time is that reminder
  // written down, not a standing fact about him.
  return RELATIVE_TIME.test(String(content ?? ""));
}

/** One row per fact, read out of the judgement's JSON. Never throws: an unreadable answer is no fact. */
/** Exported for the test that pins what a declared kind becomes; nothing else calls it. */
export function parseMemories(raw: string): ExtractedMemory[] {
  const text = raw.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (parsed as { memories?: unknown })?.memories;
  if (!Array.isArray(list)) return [];
  const out: ExtractedMemory[] = [];
  for (const item of list) {
    const row = item as { content?: unknown; kind?: unknown; importance?: unknown; about?: unknown; subject?: unknown; attribute?: unknown; span?: unknown };
    // A rule for her is not a fact about him. The extraction is asked to mark every row with who it
    // is about, and the ones it marks "her" are dropped here: on 15 Dec «خلي بالك من دلوقتي إنت ترد
    // عليّ بالعامية المصرية دايماً» was stored as «يفضل أن تكون الردود عليه بالعامية المصرية دائمًا»,
    // a preference about him that he never stated. The judgement is the model's; the filter is ours,
    // so a row it marks as an instruction can never reach the account however it is phrased.
    const about = String(row?.about ?? "").trim().toLowerCase();
    if (about && about !== "him") continue;
    const content = transcriptOnly(String(row?.content ?? "").replace(/\s+/g, " ").trim()).slice(0, 200);
    if (content.length < 6) continue;
    // The kind is the judgement's answer, and a value it did not mean to send used to become `note`
    // in silence - including «fact » with a space, and «حقيقة». Measured 22 Dec: no row in the table
    // carries an unrecognised kind, and that is not evidence the default never fired, because
    // `suly_memory_write` coerces before the insert: the table can never show the value it received.
    // What the default left behind is 34 rows with kind `note` and a `fact:` key - the judgement said
    // fact and the row landed as a note. All 34 load, because loading does not read kind, so the harm
    // is confined to what does read it: a count of facts, and the cap on preference lines.
    //
    // So the value is normalised before it is judged, and a value outside the four is decided by the
    // row's own identity rather than by a default: a row that names its subject and its attribute is
    // the shape a fact row has, and that is what the key it will be stored under says too.
    const declaredKind = String(row?.kind ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    const knownKind = ["fact", "preference", "event", "note"].includes(declaredKind);
    const hasIdentity = Boolean(
      String(row?.subject ?? "").trim() && String(row?.attribute ?? "").trim(),
    );
    const kind: MemoryKindName = knownKind
      ? (declaredKind as MemoryKindName)
      : hasIdentity
      ? "fact"
      : "note";
    const importance = Math.min(5, Math.max(1, Math.trunc(Number(row?.importance ?? 3)) || 3));
    const subject = String(row?.subject ?? "").replace(/\s+/g, " ").trim();
    const attribute = String(row?.attribute ?? "").replace(/\s+/g, " ").trim();
    // The span is kept exactly as the judgement wrote it, because it has to be findable in his
    // message: collapsing its whitespace here made a span that crossed a newline impossible to verify
    // - the line became a space on the way in - and the citation was dropped in silence. Only the
    // ends are trimmed, and the store compares against the message with its whitespace folded, so a
    // span that differs only in spacing still verifies.
    const span = String(row?.span ?? "").replace(/^\s+|\s+$/g, "");
    const category = attribute ? attributeKey(attribute) : null;
    // The value is deliberately not in the key: subject and attribute are the row, the value is what
    // that row currently says. A key with the value in it appends a correction beside the old fact.
    // The key is the subject's words plus the category, never the sentence: «أخته اسمها منة» and
    // «لديه أخت اسمها منة» are one row, whatever words the model chose that time.
    const key = subject && (category || attribute) ? factKey(`${subject} ${category ?? attribute}`) : null;
    out.push({ content, kind, importance, key, subject, attribute, category, span });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * The span of his message a fact came from, and whether those words are really in the message.
 *
 * This replaces a word-overlap test that asked whether the memory's words appear in his message, and
 * that test was the disease from the other side: a rule about words, throwing away true facts to
 * prevent false ones. Measured on 16 Dec on his own account, «أنا ساكن في طنطة وبشتغل مهندس ارمغيات»
 * produced «يعمل مهندساً» and it was dropped by both builds - «مهندساً» is not «مهندس» and «يعمل» is not
 * «بشتغل», so a fact he stated plainly looked invented. That is why his memory had no job row.
 *
 * The question that decides is a fact that exists: did the judgement cite the words it read, and are
 * those words in his message? «يعمل مهندساً» comes from «بشتغل مهندس» - different words, the same span,
 * and the span is right there in what he said. An invented fact has no span to cite, so it fails the
 * test a real one passes. No span means no evidence, so the row is not stored.
 *
 * Counted, because a judgement that stops citing spans is a judgement problem, not a filter.
 */
function normalizeSpan(value: string): string {
  return String(value ?? "")
    // Tatweel and diacritics are how a word is written, not which word it is: a copy that differs only
    // there is still the same span in his message.
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function citedSpanExists(message: string, span: string | undefined): boolean {
  const cited = normalizeSpan(span ?? "");
  if (cited.length < 2) return false;
  return normalizeSpan(message).includes(cited);
}

/**
 * A question whose answer is inside the question is not a statement of fact.
 *
 * On 15 Dec, on his own account, «أنا ساكن فين» and «بقول أنا ساكن فين» were written down as two
 * facts about him - they look like a sentence and they ask where he lives. A memory has to add
 * something his words did not already carry, so a row made only of the question's own words is
 * dropped when the turn is a question.
 */
/**
 * What she was already holding is not something he just told her.
 *
 * Measured on 15 Dec on a fresh account: he asked «اسم أختي إيه وفين ساكنة؟», she answered from the
 * block she was given, and the judgement wrote her answer back as «اسم أخته منة.» - a fourth row for
 * a fact already stored three times. The guard is on where the words came from, not on the shape of
 * the turn: a memory whose words are already in the block she was handed teaches nothing new, and a
 * question that happens to state a new fact still writes it, because those words are not in the block.
 */
/** The words a fact and a stored row can share, with the endings and the hamza forms taken off. */
/**
 * Predicates that mean the same thing, folded to one word before stemming.
 *
 * Measured live on 15 Dec, site-chat v32: one sentence about a sister's name was stored twice,
 * «لديه أخت اسمها منة» and «لديه أخت تُدعى منة», because after stemming the two sentences shared only
 * «أخت» and the second read as a new fact. Naming is naming, however the model words it.
 */
const PREDICATE_ALIASES: Record<string, string> = {
  "تدعي": "اسم",
  "تسمي": "اسم",
  "ينادي": "اسم",
  "بتنادي": "اسم",
  "اسمها": "اسم",
  "اسمه": "اسم",
  "باسم": "اسم",
  "يدعي": "اسم",
  // «يسكن» loses its last two letters to the suffix strip («كن» is a plural ending), which left the
  // city predicate with nothing to match on: measured in a test at 22:53, «يسكن في طنطا» stemmed to
  // just «طنطا», so the same fact written twice looked like two.
  "يسكن": "سكن",
  "تسكن": "سكن",
  "بيسكن": "سكن",
  "ساكن": "سكن",
  "يعيش": "سكن",
};

function stemWords(value: string): string[] {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/^(?:وال|بال|كال|فال|لل|ال|و|ب|ل|ف|ك)/u, ""))
    .map((word) => PREDICATE_ALIASES[word] ?? word)
    // A suffix is only stripped when a word is still left: «سكن» would otherwise lose «كن» and become
    // «س», which is how «يسكن في طنطا» lost its predicate and the same city looked like a new fact.
    .map((word) => {
      const stripped = word.replace(/(?:ها|هم|هما|كم|كن|نا|ين|ون|ات|ي|ه|ة|ك)$/u, "");
      return stripped.length >= 3 ? stripped : word;
    })
    .filter((word) => word.length >= 3);
}

function wordsOf(value: string): Set<string> {
  return new Set(
    String(value ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .map((word) => word.replace(/^ال/, ""))
      .filter((word) => word.length >= 3),
  );
}

function cameFromTheBlock(knownText: string | null | undefined, content: string): boolean {
  const block = String(knownText ?? "").trim();
  if (!block) return false;
  const claimed = [...wordsOf(content)];
  if (claimed.length === 0) return false;
  const known = wordsOf(block);
  const already = claimed.filter((word) => known.has(word)).length;
  return already / claimed.length >= 0.6;
}

/** One fact, one row: a row whose words are all inside another row is the same row twice. */
function dedupeWithinTurn(rows: ExtractedMemory[]): ExtractedMemory[] {
  const kept: ExtractedMemory[] = [];
  for (const row of rows) {
    const words = wordsOf(row.content);
    const swallowed = kept.some((other) => {
      const otherWords = wordsOf(other.content);
      return words.size > 0 && [...words].every((word) => otherWords.has(word));
    });
    if (!swallowed) kept.push(row);
  }
  return kept;
}

/**
 * The attribute a fact is about, from a fixed vocabulary rather than the model's own word.
 *
 * Measured on 15 Dec: the same fact stated twice left two rows, «أخته اسمها منة.» beside «لديه أخت
 * اسمها منة.», because the key was built from whatever the model called the subject that time. A key
 * that depends on the model's phrasing is not a key. The category is ours; the words are the model's.
 */
const ATTRIBUTE_STEMS: { category: string; stems: string[] }[] = [
  // «مكان» is how the judgement named a city on site-chat v42: same fact, a different word, and the
  // key came out fact:other-الحساب-صاحب-مكان instead of fact:city-... The comparison still caught a
  // repeat, but the key should not drift with the model's choice of word.
  { category: "city", stems: ["سكن", "ساكن", "يسكن", "تسكن", "مدين", "محافظ", "عنوان", "بلد", "مكان", "منطق"] },
  { category: "job", stems: ["شغل", "يعمل", "بتشتغل", "وظيف", "مهن", "يدرس", "بيدرس", "دراس"] },
  { category: "name", stems: ["اسم", "اسام", "باسم"] },
  { category: "family", stems: ["اخت", "اخو", "ابو", "امه", "ابن", "بنت", "زوج", "جوز", "اب", "عائل", "اسر", "عيل", "قراب", "اهل"] },
  { category: "taste", stems: ["يحب", "بحب", "بتحب", "يكره", "بكره", "تفضيل", "بيفضل"] },
  { category: "age", stems: ["سن", "عمر", "مواليد"] },
  { category: "health", stems: ["صح", "مرض", "دوا", "علاج", "دكتور"] },
  { category: "plan", stems: ["خط", "ناوي", "هيعمل", "ينوي", "هدف"] },
];

function categoryOf(attribute: string): string | null {
  const stems = stemWords(attribute);
  if (stems.length === 0) return null;
  for (const entry of ATTRIBUTE_STEMS) {
    if (stems.some((word) => entry.stems.some((stem) => word.startsWith(stem)))) return entry.category;
  }
  return null;
}

/**
 * The row a fact belongs to: one of the eight categories, or the model's own attribute word for
 * everything the vocabulary does not name - a fear, a promise, a pet, a religion, a deadline.
 *
 * The fallback is the attribute as the model wrote it, stemmed, so that «الخوف» and «خوف» are the
 * same row, and prefixed so it can never collide with a category name. It is a weaker key than a
 * category: the model has to reach for the same word twice. When it reaches for a different one, the
 * content check below still catches the repeat if the words overlap; a paraphrase that shares no
 * word at all and is named differently is the one case that can still leave two rows, and the
 * extraction instruction now asks for one fixed word per fact to keep that rare.
 */
function attributeKey(attribute: string): string | null {
  const category = categoryOf(attribute);
  if (category) return category;
  const stems = stemWords(attribute);
  if (stems.length === 0) return null;
  return `other:${stems.slice(0, 2).join("_")}`;
}

/**
 * The same fact said another way is the same row.
 *
 * The model names the subject in its own words each time, so the row is identified by the subject's
 * words and the attribute's category, never by the sentence. A row already in the account with the
 * same subject words and the same category is the row this memory belongs to, and the store's upsert
 * updates it instead of a second row being written beside it.
 */
async function alreadyStored(
  store: unknown,
  input: { userId: string; content: string; subject: string; attribute: string; ignore?: string | null },
): Promise<boolean> {
  const key = attributeKey(input.attribute);
  if (!key) return false;
  // A subject that is only a person's name - «منة» - leaves nothing after stemming, because a
  // two-letter name is not a word to match on. Measured on 15 Dec: that empty subject made the check
  // bail out, so «عنده أخت اسمها منة» was written beside «اسم أخته منة», two keys and two rows. An
  // empty subject now means the attribute and the content decide, not that the check is skipped.
  const subjectWords = stemWords(input.subject).filter((word) => word.length >= 3);
  try {
    const rpc = (store as { rpc?: (name: string, params: Record<string, unknown>) => Promise<{ data?: unknown; error?: unknown }> })?.rpc;
    if (typeof rpc !== "function") return false;
    const { data } = await rpc.call(store, "suly_account_memory_read", {
      p_user_id: input.userId,
      p_query: `${input.subject} ${input.attribute}`,
      p_limit: 25,
    });
    // The stamp holds this turn's own sentence, so it is not evidence that the fact is stored: it is
    // the thing being stored. Any row that is just the message he sent is skipped.
    const ignored = String(input.ignore ?? "").trim();
    const rows = (Array.isArray(data) ? data : []).filter((row) =>
      ignored.length === 0 || String((row as { content?: unknown })?.content ?? "").trim() !== ignored
    );
    // Already stored means the row says what this memory says. A corrected value is not "already
    // stored": it carries a word the row does not have, so it is written, and because the key is the
    // subject and the category it updates that row instead of adding one beside it.
    const mine = stemWords(input.content);
    return rows.some((row) => {
      const content = String((row as { content?: unknown })?.content ?? "");
      const words = stemWords(content);
      // The subject is not required to match word for word: two passes over the same turn name the
      // subject differently («الحساب صاحب» then «مكانه»), and measured live at 22:52 that difference
      // was enough to write «يسكن في طنطا» twice, thirty seconds apart, from the queued second pass.
      // What has to match is the attribute and the fact itself.
      const sameSubject = subjectWords.length === 0 || subjectWords.some((word) => words.includes(word));
      const attributeStems = key.startsWith("other:")
        ? key.slice("other:".length).split("_")
        : ATTRIBUTE_STEMS.find((entry) => entry.category === key)?.stems ?? [];
      const sameAttribute = attributeStems.some((stem) => words.some((word) => word.startsWith(stem)));
      // Same fact, not same sentence: the two rows share most of their words. A subset test was too
      // strict for live phrasing («عنده أخت اسمها منة» against «اسم أخته منة» carries «عند», which the
      // stored row never had), and a correction still writes because a new value adds a word the
      // stored row does not have, which drops the overlap below the line.
      const shared = mine.filter((word) => words.includes(word)).length;
      const union = new Set([...mine, ...words]).size;
      const saysTheSame = mine.length > 0 && union > 0 && shared / union >= 0.6;
      // A subject that shares nothing with the stored row does not save a duplicate: if the same
      // attribute is stored with the same words, it is the same fact however the model named who it
      // is about. When the subject does match, the attribute and the words still have to.
      return sameAttribute && saysTheSame;
    });
  } catch {
    return false;
  }
}

/** One model call, no tools, low ceiling: what in this turn is worth carrying forward. */
export async function extractTurnMemories(
  fetchImpl: JudgementFetch,
  endpoint: string,
  key: string,
  input: {
    message: string;
    answer: string;
    model: string;
    /**
     * What the judgement cost, reported the moment it comes back. It runs on every delivered turn, so
     * an unlogged call is a bill the owner cannot see: measured on his key, one judgement is about 404
     * tokens. The caller records it as its own attempt row with route `memory_judgement`.
     */
    onUsage?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
    /**
     * The judgement did not answer, and why, as far as the response says.
     *
     * A judgement that fails used to leave nothing behind at all: no usage, no row, no code, only a
     * console line nobody reads at the moment it matters. On 15 Dec that is why nobody could say
     * whether a missing memory was the model's answer, a filter, or a provider refusing the call.
     */
    onFailure?: (info: { status: number | null; reason: string; durationMs: number }) => void;
    /**
     * The memory block this turn was handed. A row whose words are already in it came from memory,
     * not from him, and is not written again.
     */
    knownText?: string | null;
  },
): Promise<ExtractedMemory[]> {
  const message = input.message.trim();
  if (message.length < 3) return [];
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: input.model,
        messages: [
          { role: "system", content: MEMORY_EXTRACTION_SYSTEM },
          {
            role: "user",
            content: `رسالته: ${message}\n\nردّك: ${input.answer.slice(0, 400)}`,
          },
        ],
        temperature: 0,
        max_tokens: EXTRACTION_MAX_TOKENS,
        stream: false,
      }),
    });
    if (!response.ok) {
      input.onFailure?.({ status: response.status, reason: `judgement_http_${response.status}`, durationMs: Date.now() - startedAt });
      return [];
    }
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    input.onUsage?.({
      promptTokens: Math.max(0, Math.trunc(Number(payload.usage?.prompt_tokens ?? 0)) || 0),
      completionTokens: Math.max(0, Math.trunc(Number(payload.usage?.completion_tokens ?? 0)) || 0),
      durationMs: Date.now() - startedAt,
    });
    const raw = String(payload.choices?.[0]?.message?.content ?? "");
    // The judgement is the one step with no row of its own: on 15 Dec a plain «أنا ساكن في طنطا»
    // stored nothing and there was no way to tell whether the model returned [] or a filter dropped
    // it. The raw answer is logged so the next miss is read, not guessed.
    console.log(JSON.stringify({ fn: "memory_judgement", said: raw.slice(0, 400) }));
    // The row's identity decides what can be stored: no subject or no attribute means no key, and a
    // fact with no key cannot be placed. Counted, because a judgement that keeps returning facts with
    // no identity is a judgement problem and the number is how we would know.
    const parsedRows = parseMemories(raw);
    const judged = parsedRows.filter((memory) => Boolean(memory.subject && memory.attribute));
    const withoutIdentity = parsedRows.length - judged.length;
    if (withoutIdentity > 0) {
      console.log(JSON.stringify({ fn: "memory_judgement", net: "identity", dropped: withoutIdentity }));
    }
    const inHisLanguage = judged.filter((memory) => speaksHisLanguage(memory.content, message));
    const droppedByTheNet = judged.length - inHisLanguage.length;
    if (droppedByTheNet > 0) {
      // The count, so the net stays a measurement instead of quietly becoming the mechanism.
      console.log(JSON.stringify({ fn: "memory_judgement", net: "language", dropped: droppedByTheNet }));
    }
    const notTheReminder = inHisLanguage.filter((memory) => !isTheReminderItself(memory.content, message));
    const droppedAsReminder = inHisLanguage.length - notTheReminder.length;
    if (droppedAsReminder > 0) {
      // Counted so the day the resolver lands, this number is what it replaces, and so a rule that
      // keeps firing is visible instead of being assumed right.
      console.log(JSON.stringify({ fn: "memory_judgement", net: "relative_time", dropped: droppedAsReminder }));
    }
    const cited = notTheReminder.filter((memory) => citedSpanExists(message, memory.span));
    const droppedWithoutSpan = notTheReminder.length - cited.length;
    if (droppedWithoutSpan > 0) {
      console.log(JSON.stringify({ fn: "memory_judgement", net: "span", dropped: droppedWithoutSpan }));
    }
    // The row is cited or it is not: the sentence it was read from has to be in his message, and it
    // travels with the row. There is no second pairing to get wrong.
    const parsed = cited
      .filter((memory) => !restatesTheTurn(message, memory.content))
      .filter((memory) => !cameFromTheBlock(input.knownText, memory.content));
    return dedupeWithinTurn(parsed);
  } catch (error) {
    console.warn("memory_extraction_failed", errorMessage(error));
    input.onFailure?.({ status: null, reason: `judgement_failed: ${errorMessage(error)}`.slice(0, 200), durationMs: Date.now() - startedAt });
    return [];
  }
}

export interface JudgedTurn {
  userId: string;
  message: string;
  /**
   * The row his message was stored as, when the caller knows it.
   *
   * A fact keeps a reference to the message it was read from, and the reference is only worth having
   * if it names the message rather than a copy of it. A caller that does not know the id passes
   * nothing and the row is written without a citation, which is the honest state rather than a guess
   * from the conversation's last message.
   */
  messageId?: string | null;
  surface?: string | null;
  /** The block this turn was handed, so a memory that came from it is not written back. */
  knownText?: string | null;
  answer: string;
  conversationId?: string | null;
  /** The model that answers the turn, so the extraction speaks the same model. */
  model: string;
  endpoint: string;
  key: string;
  fetchImpl: JudgementFetch;
  /** Called with what the judgement cost, so the owner's bill is measured rather than estimated. */
  onJudged?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
  /** Called when the judgement did not answer, so a missing memory has a record behind it. */
  onJudgementFailed?: (info: { status: number | null; reason: string; durationMs: number }) => void;
  /**
   * The provisional row this turn wrote before it answered.
   *
   * The reply may only claim a save when that insert returned, so the row is already in the table
   * when she speaks. The judgement then decides what the row becomes: the fact it named, a fold into
   * a fact that already had a row, or nothing at all.
   */
  stampId?: string | null;
}

/**
 * A question is not a fact about him.
 *
 * The judgement is asked what in this turn is worth carrying forward, and a question can come back as
 * one: «اسم أختي إيه وفين ساكنة؟» is a sentence about his sister, and the only thing that says it is a
 * question is the shape of the sentence. Once stored, it is a row that loads into every later turn as
 * something he told her.
 *
 * This is a net, not a repair, and it is the narrow half of one. Measured on 22 Dec over the whole
 * table: no fact row was a question, so nothing here was broken and nothing here is being fixed. The
 * wide rule - a sentence that opens with إيه, مين, فين, هو or هي - would have dropped three real facts
 * that day («هو مؤسس Suly Technologies», «هو في شارع البحر جنب مسجد سيدي عبد الله في طنطا»), and a net
 * that catches real memories is worse than no net. A sentence that ends with a question mark has no
 * such second reading.
 */
function isQuestionNotFact(content: string): boolean {
  return /[؟?]\s*$/.test(String(content ?? "").trim());
}

/**
 * Her judgement, written down. Nothing is written for a turn with nothing to carry, and every
 * failure is a turn without a memory rather than a turn that went wrong.
 */
export async function rememberWhatMatters(
  store: JudgementStore | null,
  turn: JudgedTurn,
): Promise<number> {
  if (!store || !turn.userId) return 0;
  const memories = await extractTurnMemories(turn.fetchImpl, turn.endpoint, turn.key, {
    message: turn.message,
    answer: turn.answer,
    model: turn.model,
    onUsage: turn.onJudged,
    onFailure: turn.onJudgementFailed,
    knownText: turn.knownText ?? null,
  });
  const kept = memories.filter((memory) => !isQuestionNotFact(memory.content));
  if (kept.length !== memories.length) {
    console.warn(JSON.stringify({
      fn: "memory_judgement",
      event: "question_not_stored",
      dropped: memories.length - kept.length,
    }));
  }
  let written = 0;
  let stampSettled = false;
  // The stamp has to be consumed before anything is compared against the account. It holds the
  // turn's own words, so every fact whose words sit inside that sentence looks already stored and
  // gets dropped. Measured live on site-chat v37 at 23:17: «أختي اسمها منة، وهي ساكنة في إسكندرية»
  // stored the city and lost the name, because the name was already inside the stamp's row.
  const first = kept[0];
  if (first && typeof turn.stampId === "string" && turn.stampId.length > 0) {
    try {
      // Settling writes the fact into the stamp's row, so it must not run for a fact the account
      // already has: that is how «أختي اسمها منة» became a second row beside «عنده أخت اسمها منة» on
      // site-chat v42 at 23:35, one hour after the same pair measured as one row.
      const storedAlready = Boolean(
        first.subject && first.attribute &&
          await alreadyStored(store, {
            userId: turn.userId,
            content: first.content,
            subject: first.subject,
            attribute: first.attribute,
            ignore: turn.message,
          }),
      );
      const settledId = storedAlready ? null : await settleStampedMemory(store as never, {
        userId: turn.userId,
        stampId: turn.stampId,
        content: first.content,
        memoryKey: first.key ?? factKey(first.content),
        kind: first.kind,
        importance: first.importance,
        sourceMessageId: turn.messageId ?? null,
        sourceExcerpt: transcriptOnly(first.span ?? ""),
      });
      if (typeof settledId === "string" && settledId.length > 0) {
        stampSettled = true;
        written += 1;
      }
    } catch (error) {
      console.warn("memory_stamp_settle_failed", errorMessage(error));
    }
  }
  for (const memory of kept) {
    try {
      // The first fact already lives in the row the stamp wrote, so it is not written again.
      if (stampSettled && memory === first) continue;
      if (
        memory.subject && memory.attribute &&
        await alreadyStored(store, {
          userId: turn.userId,
          content: memory.content,
          subject: memory.subject,
          attribute: memory.attribute,
          ignore: turn.message,
        })
      ) {
        continue;
      }
      const id = await rememberAccountMemory(store as never, {
        userId: turn.userId,
        content: memory.content,
        kind: memory.kind,
        scope: memory.kind === "task" ? "conversation" : "person",
        surface: turn.surface ?? "app",
        sourceRef: turn.conversationId ?? null,
        // The citation: the message this was read from, and the words inside it. Verified in the
        // store against that message on this account, never a copy of the message and never the
        // transcription envelope.
        sourceMessageId: turn.messageId ?? null,
        sourceExcerpt: transcriptOnly(memory.span ?? ""),
        importance: memory.importance,
        memoryKey: memory.key ?? null,
      });
      if (typeof id === "string" && id.length > 0) written += 1;
    } catch (error) {
      console.warn("memory_write_failed", errorMessage(error));
    }
  }
  // The stamp is not deleted, and that is the fix for the claim rather than a change of taste.
  //
  // It holds his own words, it is written before she speaks, and it is the row the reply's «سجّلت»
  // rests on. Deleting it after the sentence made that sentence a lie: measured 19 Dec on his own
  // account f980820b, a turn answered «تمام، سجّلت ده» and `agent_memories` had zero rows. A row the
  // answer pointed at stays. When the judgement names nothing it stays a note, which is never read
  // into context (`loads_into_context = false`), so it costs the block nothing and the next turn
  // still sees an account that recorded what he said.
  return written;
}
