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
  const tools: AgentTool[] = [];
  for (const id of wanted) {
    // FREE_SKILLS is the allow-list; the registry answers whether the skill is actually runnable
    // here (a skill whose test has not passed is not, and must not be offered).
    if (!FREE_SKILLS.includes(id) || !isSkillTool(id)) continue;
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
  SKILLS.filter((skill) => FREE_SKILLS.includes(skill.id)).map((skill) => [skill.id, skill.title]),
);

/** Every skill the planner may be offered, for tests and for the deploy check. */
export function freeSkillIds(): string[] {
  return FREE_SKILLS.filter((id) => isSkillTool(id));
}
