// supabase/functions/ai-router/file_delivery.ts
//
// One rule for every chat reply: the words may say a file exists, or hand over a link, only when a
// real file was written to storage in this same turn and has a real https link. Nothing in this
// module trusts the model's words about files.
//
//  - guardFileClaims   the last stop before a reply leaves. Removes `sandbox:` links (they are not
//                      links, nothing serves them), removes sentences that claim a file that does not
//                      exist, and adds either the real download link or a plain "no file" note in the
//                      language of the reply.
//  - requestedFileKind which file the person asked for, from their own words.
//  - deliverFile       writes the file (pure code, no model call, no provider key) and returns the
//                      real link, or null when it cannot. Builders and the uploader are injected.
//
// Dependency-free on purpose: index.ts imports it on every chat turn.

import { countWords, expandInstruction, lengthInstruction, needsMoreText, requestedPages } from "./page_fill.ts";

export type FileKind = "docx" | "pdf" | "xlsx" | "pptx";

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
// What the person asked for
// ---------------------------------------------------------------------------------------------

// The specific kinds come before the generic word. «مستند» means "a document" and was matching as
// docx first, so «محتاج مستند PDF عن الخطة» was built as a Word file: the person named PDF and got
// docx, because the loop below returns the first pattern that matches and never reached the PDF one.
// A named kind always beats the generic word; «مستند» on its own still falls through to docx.
const KIND_PATTERNS: Array<{ kind: FileKind; pattern: RegExp }> = [
  { kind: "pdf", pattern: /(?:\bpdf\b|بي\s?دي\s?اف|بى\s?دى\s?اف)/iu },
  { kind: "xlsx", pattern: /(?:\bxlsx?\b|\bexcel\b|إكسل|اكسل|جدول\s+بيانات|شيت)/iu },
  { kind: "pptx", pattern: /(?:\bpptx?\b|power\s?point|باوربوينت|بوربوينت|بوار\s?بوينت|عرض\s+تقديمي|سلايدات)/iu },
  { kind: "docx", pattern: /(?:\bdocx?\b|\bword\b|وورد|ورد\b|مستند)/iu },
];

/**
 * The words that make a message a request to make something.
 *
 * "ممكن تعمل لي مستند وورد" and "محتاج مستند" both asked for a Word file and both came back as plain
 * text, because the only make-words were the imperative ones (اعمل، اكتب) and the only nouns were ملف
 * and the English ones. A person asking politely, or asking for a مستند, was not recognised as asking
 * for a file at all. The polite and continuous forms, and the other nouns for the same thing, are here
 * now. The file-kind pattern still has to match too, so a sentence with one of these words and no file
 * kind is not a file request.
 */
const MAKE_WORDS =
  /(?:اعمل|اعملي|اعمليلي|تعمل|تعملي|تعمليلي|نعمل|عمل|سوي|سوّي|سويللي|اكتب|اكتبلي|تكتب|أنشئ|انشئ|أنشيء|إنشاء|انشاء|جهز|جهّز|جهزلي|جهّزلي|حضّر|حضر|حضّرلي|صمم|ابني|ولّد|ولد|حوّل|حول|صدّر|صدر|ملف|مستند|ورق|\bcreate\b|\bmake\b|\bwrite\b|\bgenerate\b|\bexport\b|\bbuild\b|\bdraft\b|\bfile\b|\bdocument\b|\bsave\b|\bdownload\b)/iu;

/** The file kind the person is asking for, or null when the message is not asking for a file. */
export function requestedFileKind(userText: string): FileKind | null {
  const text = String(userText ?? "");
  if (!MAKE_WORDS.test(text)) return null;
  for (const { kind, pattern } of KIND_PATTERNS) if (pattern.test(text)) return kind;
  return null;
}

/** Kinds the chat route can write from the reply's own text, with no model and no key. */
export function chatRouteCanWrite(kind: FileKind): boolean {
  return kind === "docx" || kind === "pdf";
}

/** System note for a turn that asked for a file the route cannot write, or can write after the reply. */
export function fileRouteInstruction(kind: FileKind): string {
  if (chatRouteCanWrite(kind)) {
    return [
      "File request: the person asked for a downloadable file.",
      "The platform builds the real file in a separate step and adds its download link under your reply.",
      "Reply with one or two short sentences in the language they wrote in saying what the file will contain. Do not paste the document, and do not tell them to copy it into Word.",
      "Do not write any link, path, sandbox: reference or file name, and do not claim the file is ready: the platform adds the link only when the file exists.",
    ].join(" ");
  }
  return [
    "File request: the person asked for a file kind this chat route cannot write yet.",
    "Never say you created, saved or attached a file and never write a link, path or sandbox: reference.",
    "Say plainly, in the language they wrote in, that you cannot produce that file from this chat yet, then give the full content as text they can copy.",
  ].join(" ");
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
];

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

export function noFileNote(arabic: boolean): string {
  return arabic
    ? "ملحوظة: ما اتعملش ملف فعلي في الرد ده، ومفيش رابط تحميل حقيقي. اعتبر أي كلام فوق عن ملف أو رابط غير صحيح. النص موجود هنا في الشات وتقدر تنسخه."
    : "Note: no real file was created in this reply and there is no real download link. Disregard anything above that mentions a file or a link. The content is in this chat, so you can copy it.";
}

export function failedFileNote(arabic: boolean): string {
  return arabic
    ? "ملحوظة: حاولت أبني الملف وما نجحش، فمفيش ملف ولا رابط تحميل. اعتبر أي كلام فوق عن ملف أو رابط غير صحيح. جرّب تاني بعد شوية."
    : "Note: I tried to build the file and it failed, so there is no file and no download link. Disregard anything above that mentions a file or a link. Please try again in a moment.";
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
  return arabic
    ? `الملف جاهز، حمّله من هنا (الرابط صالح لمدة ساعة):\n[${file.name}](${file.url})`
    : `Your file is ready. Download it here (the link works for one hour):\n[${file.name}](${file.url})`;
}

function isRealUrl(url: string): boolean {
  return /^https?:\/\/\S+$/iu.test(url);
}

/**
 * The last stop before a reply leaves. `files` are the files written in this turn, with real links.
 * Without a file, the reply cannot carry a claim of one: the claim sentences go, and the plain note
 * is added. With a file, the reply carries its real link and never a sandbox: one.
 */
export function guardFileClaims(text: string, files: RealFile[], userText = "", options: { attempted?: boolean } = {}): FileGuardResult {
  const original = String(text ?? "");
  const real = files.filter((file) => file && isRealUrl(file.url));
  const arabic = isArabic(original, userText);
  const claimed = claimsFileCreated(original);

  if (!claimed && real.length === 0 && !options.attempted) return { text: original, suffix: "", changed: false, reason: "clean" };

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
  const lines = cleaned.split("\n").map((line) => {
    if (!line.trim()) return line;
    const parts = line.split(/(?<=[.!?؟])\s+/u).filter((part) => !sentenceClaimsFile(part));
    return parts.join(" ");
  });
  cleaned = lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  const suffix = `\n\n${options.attempted ? failedFileNote(arabic) : noFileNote(arabic)}`;
  return { text: `${cleaned}${suffix}`.trimStart(), suffix, changed: true, reason: "claim_without_file" };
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

// ---------------------------------------------------------------------------------------------
// Writing the file
// ---------------------------------------------------------------------------------------------

export interface FileDeps {
  word: (title: string, content: string) => Uint8Array;
  pdf: (title: string, content: string) => Promise<Uint8Array>;
  upload: (input: { bytes: Uint8Array; filename: string; mime: string }) => Promise<{ url: string; path: string }>;
}

const MIME: Record<"docx" | "pdf", string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

function titleOf(content: string, fallback: string): string {
  const heading = /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/mu.exec(content)?.[1];
  const first = content.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  const raw = (heading ?? first ?? fallback).replace(/[*_`#>]/g, "").trim();
  return (raw || fallback).slice(0, 80);
}

function safeName(title: string, ext: string): string {
  const base = title.replace(/[\\/:*?"<>|\n\r\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "document";
  return `${base}.${ext}`;
}

/**
 * Writes the reply's own text as a real file and returns its real link. Returns null, never a fake,
 * when the kind is not writable here, the text is empty, or anything in the write or upload fails.
 */
export async function deliverFile(
  kind: FileKind,
  content: string,
  deps: FileDeps,
  log: (event: Record<string, unknown>) => void = () => {},
): Promise<RealFile | null> {
  if (!chatRouteCanWrite(kind)) return null;
  const body = String(content ?? "").replace(SANDBOX_MARKDOWN, "").replace(SANDBOX_BARE, "").trim();
  if (body.length < 20) return null;
  try {
    const title = titleOf(body, "document");
    const bytes = kind === "docx" ? deps.word(title, body) : await deps.pdf(title, body);
    if (!bytes || bytes.length < 100) throw new Error("file_bytes_empty");
    const name = safeName(title, kind);
    const stored = await deps.upload({ bytes, filename: name, mime: MIME[kind as "docx" | "pdf"] });
    if (!isRealUrl(stored.url)) throw new Error("file_link_missing");
    log({ file_delivery: "ok", kind, bytes: bytes.length });
    return { name, url: stored.url };
  } catch (error) {
    log({ file_delivery: "failed", kind, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The document skill, run from the chat route
// ---------------------------------------------------------------------------------------------

export type StepStatus = "running" | "completed" | "failed";

export interface SkillDeps {
  /** Server-side completion that writes the document text. */
  llm: (options: { messages: Array<{ role: "system" | "user"; content: string }>; maxTokens?: number; temperature?: number }) => Promise<string>;
  /** The skill dispatcher: runSkill from skills/runner.ts, given the context it needs. */
  run: (id: string, input: Record<string, unknown>) => Promise<{ ok: boolean; text?: string; files?: Array<{ name?: string; url?: string }> }>;
  /** One line per real step, for the steps list. Names only: never a link, path or key. */
  onStep?: (step: string, status: StepStatus) => void;
  log?: (event: Record<string, unknown>) => void;
}

export const SKILL_FOR_KIND: Record<"docx" | "pdf", { id: string; label: string; labelEn: string }> = {
  docx: { id: "document.word", label: "بناء ملف Word", labelEn: "Building the Word file" },
  pdf: { id: "document.pdf", label: "بناء ملف PDF", labelEn: "Building the PDF file" },
};

const WRITE_SYSTEM =
  "You write the full text of one document the person asked for. Reply with the document only, as plain Markdown: a # title, ## headings, - lists and paragraphs. " +
  "No preface, no closing remarks, no instructions about Word, no links, no file names, no placeholders in square brackets. " +
  "Write in the language the person wrote in. Do not invent names, numbers or facts they did not give. " +
  "If the person named a length, the document fills it: a requested page is a full page, with subheadings, paragraphs and lists down to the bottom, never a heading with three lines under it.";

/**
 * Runs the document skill for a file request: the model writes the text, then the real skill
 * (document.word or document.pdf) builds the file and stores it. Returns the real file, or null
 * with a short reason. A skill result with no https link is a failure, whatever its words say.
 */
export async function deliverViaSkill(
  kind: FileKind,
  userText: string,
  deps: SkillDeps,
): Promise<{ file: RealFile | null; reason: string }> {
  if (!chatRouteCanWrite(kind)) return { file: null, reason: "kind_not_supported" };
  const arabic = isArabic(userText);
  const skill = SKILL_FOR_KIND[kind as "docx" | "pdf"];
  const step = (name: string, status: StepStatus) => {
    try { deps.onStep?.(name, status); } catch { /* a step line must never break the turn */ }
  };
  const writing = arabic ? "كتابة نص المستند" : "Writing the document text";
  const building = arabic ? skill.label : skill.labelEn;
  // A page count in the request is a length, and the writer is held to it: the first draft is
  // expanded once when it stops short, because "one page" came back as 102 words and half a sheet.
  const pages = requestedPages(userText);
  const length = lengthInstruction(pages, arabic);
  const maxTokens = pages ? Math.min(6000, 1200 + pages * 1100) : 3000;
  const writeOnce = async (messages: Array<{ role: "system" | "user"; content: string }>) =>
    String(await deps.llm({ messages, maxTokens, temperature: 0.4 })).trim();
  let text = "";
  step(writing, "running");
  try {
    text = await writeOnce([
      { role: "system", content: length ? `${WRITE_SYSTEM} ${length}` : WRITE_SYSTEM },
      { role: "user", content: userText.slice(0, 4000) },
    ]);
    if (needsMoreText(text, pages)) {
      const draftWords = countWords(text);
      const expanded = await writeOnce([
        { role: "system", content: length ? `${WRITE_SYSTEM} ${length}` : WRITE_SYSTEM },
        { role: "user", content: `${userText.slice(0, 4000)}\n\n${expandInstruction(pages, countWords(text), arabic)}\n\n${text}` },
      ]);
      if (countWords(expanded) > draftWords) text = expanded;
      deps.log?.({ file_delivery: "expanded", pages, draft_words: draftWords, final_words: countWords(text) });
    }
  } catch (error) {
    deps.log?.({ file_delivery: "write_failed", error: error instanceof Error ? error.message.slice(0, 160) : "error" });
  }
  if (text.length < 40) {
    step(writing, "failed");
    return { file: null, reason: "no_document_text" };
  }
  step(writing, "completed");
  step(building, "running");
  const title = titleOf(text, "document");
  try {
    const result = await deps.run(skill.id, { title, content: text });
    const file = (result.files ?? []).find((item) => item && typeof item.url === "string" && isRealUrl(item.url));
    if (!result.ok || !file) {
      step(building, "failed");
      return { file: null, reason: "skill_returned_no_file" };
    }
    step(building, "completed");
    const storedPath = (result as { data?: { path?: unknown } }).data?.path;
    return {
      file: {
        name: String(file.name ?? safeName(title, kind)),
        url: String(file.url),
        path: typeof storedPath === "string" && storedPath ? storedPath : undefined,
      },
      reason: "ok",
    };
  } catch (error) {
    step(building, "failed");
    deps.log?.({ file_delivery: "skill_threw", error: error instanceof Error ? error.message.slice(0, 160) : "error" });
    return { file: null, reason: "skill_threw" };
  }
}
