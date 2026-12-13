// Turning a skill file into a playbook this product can run.
//
// What a contributed skill has to carry, and what happens when it does not:
//   name          from frontmatter, the file name, or the name the person typed
//   description   what it does, one paragraph
//   when          when it fires; without it there is nothing to match a request against
//   example       a real request the proof runs; without it the proof has nothing to prove
//   steps         a numbered list under a steps heading, or frontmatter steps
//   tools         only the tools this product already has
//
// A file that is missing one of these is refused with the reason, not stored half-working.
import { containsSensitiveText } from "../prompt_keys.ts";
import { checkCredentialShapes, inlineToolIds, splitToolList } from "./tools.ts";
import type { Refusal } from "./types.ts";

/** Ten, because that is how many steps retrieval hands the planner (`searchLearnedSkills` reads
 *  `steps.slice(0, 10)`). A playbook with an eleventh step would be stored with a step no turn ever
 *  sees, and its proof would fail on a step that was never going to arrive. */
const MAX_STEPS = 10;
const MAX_STEP_CHARS = 300;
const MAX_DESCRIPTION = 700;
const STEP_HEADING = /(steps?|procedure|workflow|how to|instructions?|process|خطوات|الخطوات|طريقة العمل|إزاي)/i;
const INSTRUCTION_OVERRIDE = /(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|disregard\s+(the\s+)?(system|previous)|تجاهل\s+(كل\s+)?التعليمات|انسى\s+التعليمات)/i;

export interface ParsedSkill {
  name: string;
  description: string;
  whenToUse: string;
  triggerExample: string;
  steps: string[];
  tools: string[];
  warnings: string[];
}

export interface ParseInput {
  text: string;
  /** Path inside the repository: the file name is the last resort for a name. */
  path: string;
  /** The name the person typed on the page, if any. */
  fallbackName?: string;
}

type ParseResult = { ok: true; parsed: ParsedSkill } | { ok: false; refusal: Refusal };

function refuse(code: string, message: string, detail?: string): { ok: false; refusal: Refusal } {
  return { ok: false, refusal: { code, message, detail } };
}

export function splitFrontmatter(text: string): { fields: Record<string, string>; lists: Record<string, string[]>; body: string } {
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { fields, lists, body: text };
  const lines = match[1].split(/\r?\n/);
  let current: string | null = null;
  for (const line of lines) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (pair) {
      current = pair[1].toLowerCase();
      const value = pair[2].trim().replace(/^["']|["']$/g, "");
      if (value) fields[current] = value;
      else lists[current] = lists[current] ?? [];
      continue;
    }
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && current) lists[current] = [...(lists[current] ?? []), item[1].trim().replace(/^["']|["']$/g, "")];
  }
  return { fields, lists, body: text.slice(match[0].length) };
}

function cleanStep(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_STEP_CHARS);
}

function stepsFromBody(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const underHeading: string[] = [];
  let inSection = false;
  let sectionLevel = 0;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (STEP_HEADING.test(heading[2])) {
        inSection = true;
        sectionLevel = level;
        continue;
      }
      if (inSection && level <= sectionLevel) inSection = false;
      continue;
    }
    if (!inSection) continue;
    const item = /^\s*(?:\d+[.)]|[-*+])\s+(.*)$/.exec(line);
    if (item) {
      const step = cleanStep(item[1]);
      if (step.length >= 3) underHeading.push(step);
    }
  }
  if (underHeading.length) return [...new Set(underHeading)].slice(0, MAX_STEPS);

  const ordered: string[] = [];
  for (const line of lines) {
    const item = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (item) {
      const step = cleanStep(item[1]);
      if (step.length >= 3) ordered.push(step);
    }
  }
  return [...new Set(ordered)].slice(0, MAX_STEPS);
}

function firstParagraph(body: string): string {
  const paragraph: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (paragraph.length) break;
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      if (paragraph.length) break;
      continue;
    }
    if (/^[-*+]\s|^\d+[.)]\s|^\|/.test(trimmed)) {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  return paragraph.join(" ").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
}

function cleanName(value: string): string {
  return String(value ?? "")
    .replace(/[*_`#]/g, "")
    .replace(/[«»"']/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function nameFromPath(path: string, fallback?: string): string {
  const typed = cleanName(fallback ?? "");
  if (typed.length >= 3) return typed;
  const file = path.split("/").pop() ?? "";
  const stem = file.replace(TEXT_FILE_PATTERN, "").replace(/[-_]+/g, " ").trim();
  if (/^(skill|readme|index)$/i.test(stem)) {
    const folder = path.split("/").slice(-2, -1)[0] ?? "";
    const fromFolder = folder.replace(/[-_]+/g, " ").trim();
    if (fromFolder.length >= 3) return cleanName(fromFolder);
  }
  return cleanName(stem);
}

const TEXT_FILE_PATTERN = /\.(md|markdown|mdc|txt)$/i;

/** When the file does not say when it fires, the description usually does: "Use when ...". */
function useWhenFromDescription(description: string): string {
  const english = /\buse (?:this |the )?(?:skill|playbook|tool)?\s*when\b[:\s]+([^.]{8,220})/i.exec(description)
    || /\bwhen (?:the )?(?:user|someone|you) (?:asks|wants|needs)[^.]{6,200}/i.exec(description);
  if (english) return (english[1] ?? english[0]).trim();
  const arabic = /(?:استخدمها|بتتستخدم|تستخدمها|تستخدم|تستعملها)\s+(لما[^.]{6,220})/i.exec(description);
  return arabic ? arabic[1].trim() : "";
}

/** The file may say when it fires further down, in its own sentence. */
function useWhenFromText(body: string): string {
  const english = /\buse (?:this|it|the skill) when\b[:\s]+([^.]{8,220})/i.exec(body)
    || /\bwhen (?:the )?(?:user|someone) (?:asks|wants|needs)[^.]{6,200}/i.exec(body);
  if (english) return (english[1] ?? english[0]).trim();
  const arabic = /(?:استخدمها|استخدمه|بتتستخدم|تستخدمها|تستخدم)\s+(لما[^.]{6,220})/i.exec(body);
  return arabic ? arabic[1].trim() : "";
}

export function parseSkillFile(input: ParseInput): ParseResult {
  const text = String(input.text ?? "");
  if (text.trim().length < 40) return refuse("empty_file", "الملف صغير أوي، مفيش فيه مهارة.");
  if (INSTRUCTION_OVERRIDE.test(text)) {
    return refuse("instruction_override", "الملف بيحاول يغيّر تعليمات المساعد. مش هعمله مهارة.");
  }
  if (containsSensitiveText(text)) {
    return refuse("has_credential", "الملف فيه حاجة شكلها مفتاح أو سر. مش هحفظها ولا هعملها مهارة.");
  }
  const credential = checkCredentialShapes(text);
  if (credential) return { ok: false, refusal: credential };

  const { fields, lists, body } = splitFrontmatter(text);
  const warnings: string[] = [];

  const steps = (lists.steps ?? lists["الخطوات"] ?? []).length
    ? [...new Set((lists.steps ?? lists["الخطوات"]).map(cleanStep).filter((step) => step.length >= 3))].slice(0, MAX_STEPS)
    : stepsFromBody(body);
  if (steps.length === 0) {
    return refuse("no_steps", "الملف مفيهوش خطوات واضحة. حط قسم اسمه Steps أو خطوات وجواه خطوات مرقّمة.");
  }

  const name = nameFromPath(input.path, fields.name ?? input.fallbackName);
  if (name.length < 3) return refuse("bad_name", "اكتب اسم للمهارة (٣ حروف على الأقل).");

  const description = cleanStep(fields.description ?? fields.summary ?? firstParagraph(body)).slice(0, MAX_DESCRIPTION);
  if (description.length < 10) return refuse("no_description", "الملف مش بيقول المهارة بتعمل إيه.");

  let whenToUse = cleanStep(fields.when ?? fields.when_to_use ?? fields.whentouse ?? (lists.triggers ?? [])[0] ?? "");
  if (!whenToUse) {
    whenToUse = useWhenFromDescription(description) || useWhenFromText(body);
    if (whenToUse) warnings.push("وقت الاستخدام متاخد من كلام الملف.");
  }
  if (!whenToUse) {
    whenToUse = `لما تطلب مني ${name}`;
    warnings.push("الملف مبيقولش بتتستخدم إمتى، فكتبت السطر من الاسم.");
  }

  const triggerExample = cleanStep(
    fields.example ?? fields.examples ?? (lists.examples ?? [])[0] ?? fields.trigger ?? (lists.triggers ?? [])[0] ?? whenToUse,
  ).slice(0, 300);
  if (triggerExample.length < 8) {
    return refuse("no_trigger", "المهارة محتاجة مثال طلب حقيقي (سطر example في أول الملف) عشان الاختبار يشتغل عليه.");
  }

  const tools = splitToolList([
    fields.tools ?? "",
    fields.allowed_tools ?? "",
    fields["allowed-tools"] ?? "",
    ...(lists.tools ?? []),
    ...(lists["allowed-tools"] ?? []),
  ]);
  const allTools = [...new Set([...tools, ...inlineToolIds(steps)])];

  return {
    ok: true,
    parsed: { name, description, whenToUse, triggerExample, steps, tools: allTools, warnings },
  };
}
