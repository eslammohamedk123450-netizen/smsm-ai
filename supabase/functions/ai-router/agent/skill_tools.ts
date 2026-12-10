// Which skills the planner is offered.
//
// The executor has always been able to run a skill by id: index.ts looks the name up with
// `isSkillTool` and hands it to runSkill. What it never got was a planner that could ask for one.
// The surface the planner sees came from the database rows alone, so a request for a Word file had
// no tool to call, the model wrote the article in prose, and the turn ended as "no tool ran".
//
// This module builds the missing half. It offers only skills that cost nothing to run: pure code
// and the model pool the chat already uses. No provider key, no per-use vendor charge. Every
// metered skill stays out on purpose (deep search, invoice extraction, OCR, the connected accounts),
// because the launch is free and a metered skill must not be reachable in free mode.
//
// The media family is the one addition: image out, image edit, speech out, speech in. It spends a
// provider call on the platform's own key and never a credit of the person's, and the Studio shows
// the same four tiles, so leaving it off this list was the reason a picture request in the chat
// ended as "no tool ran" while the Studio tile sat there working.
//
// The list is intent-gated, not "all 130 skills": the tool block is paid for on every turn, so a
// plain question carries none of it.
import { getSkill, isSkillTool, SKILLS } from "../skills/registry.ts";
import type { SkillSpec } from "../skills/types.ts";
import type { AgentTool } from "./orchestrator.ts";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/iu;
const FILE_WORDS = /(ملف|مستند|docx|pdf|word|excel|xlsx|pptx|powerpoint|csv|تقرير|عرض\s*تقديمي|report)/iu;
const SPREADSHEET_WORDS = /(excel|xlsx|شيت|سبريدشيت|جدول\s*بيانات|spreadsheet)/iu;
const SLIDES_WORDS = /(pptx|powerpoint|عرض\s*تقديمي|سلايد|شرائح|presentation|slides)/iu;
const PDF_LINK = /https?:\/\/[^\s<>"')\]]+\.pdf(?:[?#][^\s]*)?/iu;

/** A verb that means "make one". "اقرأ الصورة دي" is a read, not this. */
const MAKE_VERB = /(اعمل|أعمل|اعملي|أعملي|تعمل|تعملي|ارسم|ارسمي|ارسملي|سوي|سوّي|انشئ|أنشئ|اصنع|generate|create|make|draw|render)/iu;
/**
 * A change asked for by name. Matched word by word, not by substring: "صغيرة" carries "غيرة"
 * inside it, and a substring match turned every kitten picture into an edit request.
 */
const EDIT_ROOTS = ["عدل", "غير", "بدل", "شيل", "احذف", "امسح", "edit", "change", "remove", "replace"];
const WANT_WORD = /(عايز|عاوز|محتاج|محتاجة|أريد|اريد|عاوزة|want|need)/iu;
/** The thing itself: a picture, a drawing, a logo, a poster. */
const PICTURE_WORD = /(صور[ةه]|صور|رسم[ةه]|لوجو|شعار|تصميم|بوستر|بانر|image|picture|photo|drawing|logo|poster|banner)/iu;
/** A picture that already exists, so an edit has something to work on. */
const EXISTING_PICTURE = /(الصور[ةه]|الصور|الرسم[ةه]|المرفق|اللي بعته|اللى بعته|اللي في المكتبة|the (image|picture|photo)|this (image|picture|photo)|attached)/iu;
/** The part of a picture an edit names without calling it a picture. */
const PICTURE_PART = /(خلفي|لون|background|colou?r)/iu;
/** Sound coming out: a voice note read from text. */
const SPEECH_WORD = /(صوت|بصوت|فويس|voice|audio|mp3|نطق|speech|tts)/iu;
const SPEAK_VERB = /(اقرا|اقرأ|قراها|اقرالي|قول|قولي|قولها|انطق|سجل|سجّل|حوّل|حول|read|say|speak|record|convert)/iu;
/** Sound going in: a recording turned into text. */
const TRANSCRIBE_WORD = /(فرّغ|فرغ|تفريغ|transcri|تحويل\s*الصوت|الصوت\s*لنص|نص\s*المقطع|نص\s*التسجيل|كلام\s*المقطع|subtitle)/iu;

/**
 * The words of the message, with the vowel marks dropped and any attached و/ب/ف/ك peeled off the
 * front of each one. The marks matter: a shadda is not a letter, so a naive split cuts "عدّل" in two.
 */
function wordsOf(source: string): string[] {
  return source
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean)
    .map((word) => word.replace(/\p{M}+/gu, "").replace(/^[وبفك]/, ""));
}

/**
 * The media skills this message asks for. Intent only: whether the platform can actually run one is
 * the capability gate's question, and it answers with a sentence rather than a dead end.
 */
export function mediaSkillIntents(text: string): string[] {
  const source = String(text ?? "");
  if (!source.trim()) return [];
  const words = wordsOf(source);
  const asked: string[] = [];
  const picture = PICTURE_WORD.test(source);
  const making = MAKE_VERB.test(source) || WANT_WORD.test(source);
  const editing = words.some((word) => EDIT_ROOTS.some((root) => word === root || word.startsWith(root)));
  if (picture && making && !editing) asked.push("media.image_generate");
  if (editing && (picture || PICTURE_PART.test(source)) && (EXISTING_PICTURE.test(source) || PICTURE_PART.test(source))) {
    asked.push("media.image_edit");
  }
  if (SPEECH_WORD.test(source) && SPEAK_VERB.test(source)) asked.push("media.text_to_speech");
  if (TRANSCRIBE_WORD.test(source)) asked.push("media.transcribe");
  return asked;
}

/**
 * The skills this module is allowed to offer. Adding a name here is a promise that running it costs
 * nothing: no provider key and no per-use charge. A metered skill in this set would be reachable in
 * free mode, which is the one thing the owner ruled out.
 */
export const FREE_SKILLS: ReadonlyArray<string> = [
  "document.word",
  "document.pdf",
  "document.excel",
  "document.presentation",
  "reading.link_summary",
  "reading.pdf_text",
];

/**
 * The media skills. They are not free in the credits sense: each one spends one provider call on the
 * platform's own key, and none of them ever shows the person a credit, a price or a provider name.
 * They are offered because the Studio already shows these four tiles, and a tile the chat cannot
 * reach is exactly the disagreement this list removes.
 */
export const MEDIA_SKILLS: ReadonlyArray<string> = [
  "media.image_generate",
  "media.image_edit",
  "media.text_to_speech",
  "media.transcribe",
];

/** Everything this module may put in front of the planner. */
export const OFFERED_SKILLS: ReadonlyArray<string> = [...FREE_SKILLS, ...MEDIA_SKILLS];

/** The planner tool for one skill, in the shape the loop and the executor both accept. */
export function skillTool(skill: SkillSpec): AgentTool {
  return {
    name: skill.id,
    description: skill.description,
    effect: skill.effect,
    inputSchema: { type: "object", properties: skill.props, required: skill.required, additionalProperties: false },
    requiresApproval: skill.effect === "write",
    available: true,
  };
}

/**
 * The skills worth offering for this message. A file word offers the document builders, a link
 * offers the reader. Anything else offers nothing, so an ordinary question pays for no extra tools.
 */
export function plannerSkillTools(userText: string): AgentTool[] {
  const text = String(userText ?? "");
  if (!text.trim()) return [];
  const wanted = new Set<string>();
  if (FILE_WORDS.test(text)) {
    wanted.add("document.word");
    wanted.add("document.pdf");
  }
  if (SPREADSHEET_WORDS.test(text)) wanted.add("document.excel");
  if (SLIDES_WORDS.test(text)) wanted.add("document.presentation");
  if (URL_PATTERN.test(text)) {
    wanted.add("reading.link_summary");
    if (PDF_LINK.test(text)) wanted.add("reading.pdf_text");
  }
  for (const id of mediaSkillIntents(text)) wanted.add(id);
  const tools: AgentTool[] = [];
  for (const id of wanted) {
    // OFFERED_SKILLS is the allow-list; the registry answers whether the skill is actually runnable
    // here (a skill whose test has not passed is not, and must not be offered).
    if (!OFFERED_SKILLS.includes(id) || !isSkillTool(id)) continue;
    const skill = getSkill(id);
    if (skill) tools.push(skillTool(skill));
  }
  return tools;
}

/**
 * Step labels for the panel. Without these a skill step reads "تنفيذ خطوة الوكيل" and the person
 * cannot tell a Word build from a link read.
 */
export const SKILL_STEP_LABELS: Record<string, string> = Object.fromEntries(
  SKILLS.filter((skill) => OFFERED_SKILLS.includes(skill.id)).map((skill) => [skill.id, skill.title]),
);

/** Every free skill the planner may be offered, for tests and for the deploy check. */
export function freeSkillIds(): string[] {
  return FREE_SKILLS.filter((id) => isSkillTool(id));
}

/** Every skill the planner may be offered at all, free and media alike. */
export function offeredSkillIds(): string[] {
  return OFFERED_SKILLS.filter((id) => isSkillTool(id));
}
