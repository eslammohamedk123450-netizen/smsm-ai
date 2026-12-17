// supabase/functions/ai-router/file_delivery.ts
//
// One rule for every chat reply: the words may say a file exists, or hand over a link, only when a
// real file was written to storage in this same turn and has a real https link. Nothing in this
// module trusts the model's words about files.
//
//  - guardFileClaims   the last stop before a reply leaves, on the one path where the turn's own files
//                      are known. Removes `sandbox:` links (they are not links, nothing serves them),
//                      removes sentences that claim a file that does not exist, and adds the real
//                      download link when there is one. It never writes a note about the reply: the
//                      wrong sentence goes and the rest stands, and when nothing stands the turn is
//                      one plain sentence.
//
// It is called with the files the turn produced, never with a constant. A caller that has no file
// list to pass does not call it: a guard fed `[]` on a path that cannot produce a file can only delete
// an answer, and that is how a correct invoice summary became «ملحوظة: ... اعتبر أي كلام فوق غير
// صحيح» on 17 Dec.
//  - fileLinkLine      the line that hands a real file over.
//
// This module no longer decides what a person asked for. It used to hold requestedFileKind, a word
// list that read a sentence to decide whether it was a file request, and the pre-route that turned
// that decision into a deterministic build. Both are gone: a word list cannot survive a person who
// phrases things unusually, and the choice of what to do with a message belongs to the model that
// reads it. What stays here is the check on the reply, which compares what the words claim against
// the files the turn actually produced.
//
// Dependency-free on purpose: index.ts imports it on every chat turn.

export interface RealFile {
  name: string;
  url: string;
  /** Where the file sits in our own storage. This is the handle the app fetches with, so no URL
   *  and no expiry ever reaches the screen. */
  path?: string;
}

export interface FileGuardResult {
  /** The full reply to store or return in one piece. */
  text: string;
  /** What to append to a reply that has already been streamed. Empty when nothing is added. */
  suffix: string;
  changed: boolean;
  reason: "clean" | "file_attached" | "claim_without_file";
}

const ARABIC = /[\u0600-\u06FF]/u;

export function isArabic(...samples: string[]): boolean {
  return samples.some((sample) => ARABIC.test(sample ?? ""));
}

// ---------------------------------------------------------------------------------------------
// Reading the words
// ---------------------------------------------------------------------------------------------

const NEGATION =
  /(?:لا\s+(?:أستطيع|استطيع|أقدر|اقدر|يمكنني)|ما\s*(?:أقدر|اقدر|قدرتش|عملتش|أنشأتش|انشأتش)|مش\s+(?:قادر|هقدر)|لم\s+(?:أ|ا)|لا\s+(?:أ|ا)نشئ|لسه\s+مش|\b(?:cannot|can't|can not|unable|not able|did not|didn't|haven't|have not|no file|not yet)\b)/iu;

const FILE_NOUN = String.raw`(?:ملف|مستند|وورد|ورد|word|docx?|pdf|بي\s?دي\s?اف|إكسل|اكسل|excel|xlsx?|spreadsheet|عرض\s+تقديمي|بوربوينت|powerpoint|pptx?|file|document|attachment)`;
const CLAIM_PATTERNS: RegExp[] = [
  new RegExp(String.raw`(?:أنشأت|انشأت|أنشات|انشات|قمت\s+ب(?:إ|ا)نشاء|تم\s+(?:إ|ا)نشاء|تم\s+(?:حفظ|تجهيز|تحضير|إعداد|اعداد)|عملت|جهّزت|جهزت|حضّرت|حضرت|حفظت|أعددت|اعددت|صنعت|كتبت)[^.!?\n]{0,60}${FILE_NOUN}`, "iu"),
  new RegExp(String.raw`${FILE_NOUN}[^.!?\n]{0,40}(?:جاهز|اتعمل|تم\s+(?:إ|ا)نشاؤه|تم\s+حفظه|مرفق)`, "iu"),
  /(?:رابط\s+(?:ال)?تحميل|حمّل(?:ه|ي)?\s+من\s+(?:هنا|الرابط)|تقدر\s+تحمّل|يمكنك\s+(?:تحميل|تنزيل))/iu,
  new RegExp(String.raw`\b(?:i(?:'ve|\s+have)?\s+)?(?:created|generated|made|saved|prepared|attached|built)\b[^.!?\n]{0,60}\b${FILE_NOUN}`, "iu"),
  /\b(?:download\s+(?:it|the\s+file|your\s+file|link)|here(?:'s|\s+is)\s+(?:the|your)\s+(?:file|link|download))\b/iu,
  // The verbs a reply actually used on 15 Dec, when a logo skill completed and the words promised a
  // saved file twice: «تم تصميم الشعار وحفظه كملف SVG»، «الرابط صالح لمدة ساعة». A list of creation
  // verbs will always be one verb behind the model, so the noun beside it is what makes the claim.
  new RegExp(String.raw`تم\s+(?:تصميم|إنشاء|انشاء|عمل|تجهيز|تحضير|حفظ|إعداد|اعداد)[^.!?\n]{0,60}(?:${FILE_NOUN}|svg|png|jpe?g|webp|gif|zip)`, "iu"),
  /(?:الرابط|اللينك)\s+(?:صالح|شغال|متاح|جاهز|ده|هو)|صالح\s+لمدة/iu,
];

/**
 * A handover with nothing after it: the line promises a link and then stops.
 *
 * «الرابط صالح لمدة ساعة:» and «الملف جاهز، حمّله من هنا:» are claims on their structure alone - the
 * colon is where the link should be. Matching the shape rather than the verb is what stops this list
 * from being one verb behind the model every time.
 *
 * "Nothing after it" is the whole condition, so it is read from the text and not from the sentence:
 * the line is the last one, or the next line is blank. A colon followed by content lines is an
 * introduction - «دي محتويات الملف:» then the items - and deleting that would cost a good answer and
 * accuse it of a lie. The deploy lane's gate caught exactly that on 15 Dec.
 */
const HANDOVER_WORDS = /(?:رابط|لينك|تحميل|حمّل|ملف|صورة|download|link|file)/iu;

/** Whether line `index` promises a handover and is followed by nothing. */
export function isDanglingHandover(lines: readonly string[], index: number): boolean {
  const line = String(lines[index] ?? "").trim();
  if (!/[:：]\s*$/u.test(line)) return false;
  if (!HANDOVER_WORDS.test(line)) return false;
  const next = lines[index + 1];
  return next === undefined || next.trim() === "";
}

/** Whether any line in the text is a handover with nothing after it. */
export function hasDanglingHandover(text: string): boolean {
  const lines = String(text ?? "").split("\n");
  return lines.some((_line, index) => isDanglingHandover(lines, index));
}

// sandbox:/name.docx, [label](sandbox:/name.docx), <sandbox:...>
const SANDBOX_MARKDOWN = /!?\[([^\]]*)\]\(\s*sandbox:[^)\s]*\s*\)/giu;
const SANDBOX_BARE = /<?\bsandbox:[^\s)>\]]+>?/giu;

export function hasSandboxLink(text: string): boolean {
  return /\bsandbox:/iu.test(String(text ?? ""));
}

/** Removes every sandbox: link and keeps the rest of the words. */
export function removeSandboxLinks(text: string): string {
  return String(text ?? "")
    .replace(SANDBOX_MARKDOWN, (_whole, label: string) => label ?? "")
    .replace(SANDBOX_BARE, "");
}

function sentenceClaimsFile(sentence: string): boolean {
  if (NEGATION.test(sentence)) return false;
  return CLAIM_PATTERNS.some((pattern) => pattern.test(sentence));
}

/** True when the words say a file was made or can be downloaded. Denials do not count. */
export function claimsFileCreated(text: string): boolean {
  const value = String(text ?? "");
  if (hasSandboxLink(value)) return true;
  if (hasDanglingHandover(value)) return true;
  return value.split(/(?<=[.!?؟\n])/u).some((sentence) => sentenceClaimsFile(sentence));
}

function baseName(ref: string): string {
  const cleaned = ref.replace(/^<|>$/g, "").replace(/^sandbox:/i, "").split(/[?#]/)[0] ?? "";
  try {
    return decodeURIComponent(cleaned.split("/").pop() ?? "");
  } catch {
    return cleaned.split("/").pop() ?? "";
  }
}

// ---------------------------------------------------------------------------------------------
// The guard
// ---------------------------------------------------------------------------------------------

/**
 * The one sentence a turn gets when its only content was a claim of a file.
 *
 * It is an answer, not a note about an answer. The sentence this replaced said «اعتبر أي كلام فوق عن
 * ملف أو رابط غير صحيح» - it told the person to distrust the reply they had just read, and on 17 Dec
 * at 13:12 it was served on its own in place of a whole invoice summary. A guard has no business
 * addressing the person about its own work: it removes the wrong sentence and leaves a good reply, and
 * only when nothing is left does it answer with one plain sentence like this one.
 */
export function noFileNote(arabic: boolean): string {
  return arabic
    ? "مش قدرت أجهّز الملف ده فعليًا في الرد ده."
    : "I couldn't actually make that file in this reply.";
}

// ---------------------------------------------------------------------------------------------
// The picture claim
// ---------------------------------------------------------------------------------------------

/**
 * The words that say a picture was made, and the markdown image a draft writes to stand in for one.
 *
 * This is the file claim's picture half, and it exists for the same reason the file half does: the
 * sentence is written by a model, the picture is made by a skill, and the two can disagree. Before
 * the picture decision moved to the model, the pre-route made the picture itself before any model
 * spoke, so "اتفضل الصورة" only ever appeared above a real file. Now the model writes that sentence
 * whether or not media.image_generate ran, and this is what keeps it from standing over a failure.
 */
const PICTURE_NOUN = /(صورة|صور|رسمة|لوجو|تصميم|image|picture|photo|drawing|logo)/iu;
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/gu;
const PICTURE_CLAIMS: RegExp[] = [
  new RegExp(String.raw`(?:اتفضل|دي|هي|جاهزة|عملت|عملتلك|رسمت|صممت|طلعت|generated|made|created|here(?:'s| is))[^.!?\n]{0,40}${PICTURE_NOUN.source}`, "iu"),
  new RegExp(String.raw`${PICTURE_NOUN.source}[^.!?\n]{0,25}(?:جاهزة|اتعملت|تحت|دي|above|below)`, "iu"),
];

/**
 * The one sentence a turn gets when its only content was a claim of a picture.
 *
 * It is an answer, not a note about an answer. It used to open with «ملحوظة:» and stand after (or
 * instead of) the reply, which is the same thing that cost the invoice summary on 17 Dec: a guard
 * talking about the reply instead of fixing it.
 */
export function noPictureNote(arabic: boolean): string {
  return arabic
    ? "مش قدرت أطلع الصورة دي فعليًا. لو عايزها جرّب تطلبها تاني."
    : "I couldn't actually make that picture. Ask for it again if you want it.";
}

/**
 * The reply with any claim of a picture removed, when the turn produced no picture file.
 *
 * It refuses rather than rewrites: the sentences that claim a picture are dropped and the rest stands,
 * because the rest is usually a real answer that happened to end in a promise.
 */
export function guardPictureClaims(text: string, made: boolean, arabic: boolean): { text: string; changed: boolean } {
  const original = String(text ?? "");
  if (made) return { text: original, changed: false };
  const claims = (sentence: string): boolean => {
    if (NEGATION.test(sentence)) return false;
    return PICTURE_CLAIMS.some((pattern) => pattern.test(sentence));
  };
  const kept = original
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      const parts = line.split(/(?<=[.!?؟])\s+/u).filter((part) => !claims(part));
      return parts.join(" ");
    })
    .join("\n")
    .replace(MARKDOWN_IMAGE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  if (kept === original.trimEnd()) return { text: original, changed: false };
  // The wrong sentences are gone; what is left is the answer, and nothing is added after it. A reply
  // that was only the claim gets one plain sentence instead of a note about the words above it.
  if (!kept.trim() || !startsAnAnswer(kept)) return { text: noPictureNote(arabic), changed: true };
  return { text: kept, changed: true };
}

/**
 * The line that hands a file over. The app turns this into a download card that fetches the file
 * with the person's own session, so the message carries our own reference and never a provider URL
 * with an expiry on it. Without a stored path there is nothing to fetch by, so the old link is the
 * only way the file can still reach the person, and a working download beats a tidy message.
 */
export function fileLinkLine(file: RealFile, arabic: boolean): string {
  if (file.path) {
    const ref = `solina-file:${encodeURIComponent(file.path)}`;
    return arabic ? `الملف جاهز: ${file.name}\n[${file.name}](${ref})` : `Your file is ready: ${file.name}\n[${file.name}](${ref})`;
  }
  // No expiry is promised here: the only thing this code knows is that the upload returned a link,
  // and "one hour" was a number nobody checked.
  return arabic
    ? `الملف جاهز، حمّله من هنا:\n[${file.name}](${file.url})`
    : `Your file is ready. Download it here:\n[${file.name}](${file.url})`;
}

/** Does this text start a sentence, or is it the tail of one that was removed? */
function startsAnAnswer(text: string): boolean {
  const head = text.trim();
  if (!head) return false;
  // A continuation opens with a connective and expects the sentence before it to exist.
  if (/^(?:أو|او|و|لكن|لكنّ|ثم|كمان|كذلك|بل|إلا|الا|or|and|but|also)\s/iu.test(head)) return false;
  if (/^(?:[،,]|-|\)|\])/u.test(head)) return false;
  return true;
}

function isRealUrl(url: string): boolean {
  return /^https?:\/\/\S+$/iu.test(url);
}

/**
 * The last stop before a reply leaves. `files` are the files written in this turn, with real links.
 * Without a file, the reply cannot carry a claim of one: the claim sentences go, and the plain note
 * is added. With a file, the reply carries its real link and never a sandbox: one.
 */
export function guardFileClaims(text: string, files: RealFile[], userText = ""): FileGuardResult {
  const original = String(text ?? "");
  const real = files.filter((file) => file && isRealUrl(file.url));
  const arabic = isArabic(original, userText);
  const claimed = claimsFileCreated(original);

  if (!claimed && real.length === 0) return { text: original, suffix: "", changed: false, reason: "clean" };

  let cleaned = original;
  // 1. A sandbox: link is never kept. If its name matches a real file it becomes that file's link.
  const byName = new Map(real.map((file) => [file.name.toLowerCase(), file]));
  const swap = (label: string, ref: string, image = false): string => {
    const hit = byName.get(baseName(ref).toLowerCase());
    if (hit && !image) return `[${label || hit.name}](${hit.url})`;
    return label && !image ? label : "";
  };
  cleaned = cleaned.replace(SANDBOX_MARKDOWN, (whole, label: string) => {
    const ref = /\(\s*(sandbox:[^)\s]*)\s*\)/iu.exec(whole)?.[1] ?? "";
    return swap(label, ref, whole.startsWith("!"));
  });
  cleaned = cleaned.replace(SANDBOX_BARE, (ref) => swap("", ref));

  if (real.length > 0) {
    const shown = real.filter((file) => !cleaned.includes(file.url));
    const suffix = shown.length ? `\n\n${shown.map((file) => fileLinkLine(file, arabic)).join("\n")}` : "";
    const next = `${cleaned.trimEnd()}${suffix}`;
    return { text: next, suffix, changed: next !== original, reason: "file_attached" };
  }

  // 2. No real file: drop the sentences that claim one, keep everything else, say it plainly.
  const sourceLines = cleaned.split("\n");
  const lines = sourceLines.map((line, index) => {
    if (!line.trim()) return line;
    // A line that is a handover and has nothing after it goes whole: its claim is the line.
    if (isDanglingHandover(sourceLines, index)) return "";
    // A handover that names the file instead of linking it is the same claim in another shape:
    // «Download: a.docx» and «تحميل الملف: a.docx» promise a file with no link in the line at all.
    // It goes with the claim that introduced it, because the file it names does not exist.
    if (!/https?:\/\/|solina-file:/iu.test(line) && /(?:تحميل|حمّل|تنزيل|رابط|لينك|download|link)\s*[:：]/iu.test(line)) return "";
    const parts = line.split(/(?<=[.!?؟])\s+/u).filter((part) => !sentenceClaimsFile(part));
    return parts.join(" ");
  });
  cleaned = lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  // What is left has to be an answer of its own. Measured 17 Dec: the claim was the opening sentence,
  // and the person was served the tail of it - «أو لو حاطّه في Drive أو Gmail، قولّي وأنا أحاول
  // أوصله.» - a reply that starts mid-thought. Nothing is cut in the middle and nothing is left
  // dangling: what is left is either an answer or it is not.
  //
  // When it is not, the turn gets one plain sentence and nothing else. It used to get a note appended
  // to (or standing in for) the reply that told the person to distrust the words above it; the words
  // above it were the answer, and on 17 Dec the note was served alone in place of the invoice.
  if (!cleaned.trim() || !startsAnAnswer(cleaned)) {
    return { text: noFileNote(arabic), suffix: "", changed: true, reason: "claim_without_file" };
  }
  // What is left is a good answer, so it is served whole and nothing is added. The wrong sentence is
  // gone; a reply plus a note about the reply is not a reply.
  return { text: cleaned, suffix: "", changed: true, reason: "claim_without_file" };
}

/**
 * Whether this turn handed the person a real file, read from the guard's own verdict and never from
 * a link in the words. A file this platform holds is handed over as `solina-file:<path>`, which is
 * not a URL, so an https test on the reply said "no file" for every delivered file and the failure
 * sentence replaced the real link.
 */
export function deliveredFile(guard: FileGuardResult): boolean {
  return guard.reason === "file_attached";
}
