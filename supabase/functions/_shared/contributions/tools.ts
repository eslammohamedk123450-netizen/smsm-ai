// What a contributed playbook is allowed to ask for.
//
// A contributed skill composes the tools this product already has. It cannot mint one, and it
// cannot bring its own credential or its own outside service: a step that names either is refused
// here, by name, before the skill is stored. That is the whole guardrail in one place.
import type { Refusal } from "./types.ts";

/** A tool this product exposes to the planner, e.g. document.word or gmail.search. */
const TOOL_ID = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
/** A Composio action or any other ALL_CAPS action name: an outside service, not one of our tools. */
const ACTION_NAME = /^[A-Z][A-Z0-9_]{3,}$/;
/** A tool id written inside a sentence, in backticks. */
const INLINE_TOOL = /`([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)`/g;
/** A step that tries to bring its own credential. */
const CREDENTIAL_SHAPE = /\b(sk-[A-Za-z0-9_-]{16,}|ck_[A-Za-z0-9]{12,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[bap]-[A-Za-z0-9-]{10,})/;

export function normalizeToolName(value: string): string {
  return String(value ?? "").trim().replace(/^`|`$/g, "").replace(/[.,;:]$/, "").trim();
}

/** Split a tools field that may be one line, commas, or a list. */
export function splitToolList(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    for (const piece of String(value ?? "").split(/[,\n]/)) {
      const name = normalizeToolName(piece);
      if (name) out.push(name);
    }
  }
  return [...new Set(out)];
}

/** Every tool id a step mentions in backticks. */
export function inlineToolIds(steps: string[]): string[] {
  const found = new Set<string>();
  for (const step of steps) {
    for (const match of String(step ?? "").matchAll(INLINE_TOOL)) found.add(match[1]);
  }
  return [...found];
}

/**
 * The refusal for a playbook that asks for something we do not have, or null when it asks for
 * nothing but registered tools.
 */
export function checkToolSurface(tools: string[], registered: Set<string>): Refusal | null {
  for (const tool of tools) {
    if (registered.has(tool)) continue;
    if (ACTION_NAME.test(tool) || /^composio:/i.test(tool) || /^action:/i.test(tool)) {
      return {
        code: "new_surface",
        message: `المهارة دي بتشغّل خدمة برّه مش مربوطة بحسابك: ${tool}. مش هضيفها.`,
        detail: `outside action: ${tool}`,
        tool,
      };
    }
    if (TOOL_ID.test(tool)) {
      return {
        code: "missing_tool",
        message: `المهارة بتطلب أداة مش عندنا: ${tool}. شيل الخطوة دي أو استبدلها بأداة من كتالوج المهارات.`,
        detail: `unknown tool id: ${tool}`,
        tool,
      };
    }
    return {
      code: "missing_tool",
      message: `المهارة بتطلب أداة مش عندنا: ${tool}. إحنا بنشغّل أدوات سولينا بس، زي document.word أو gmail.search.`,
      detail: `unknown tool: ${tool}`,
      tool,
    };
  }
  return null;
}

/** A credential written into the file is not a skill: it is a leak waiting to be stored. */
export function checkCredentialShapes(text: string): Refusal | null {
  const match = String(text ?? "").match(CREDENTIAL_SHAPE);
  if (!match) return null;
  return {
    code: "has_credential",
    message: "الملف فيه حاجة شكلها مفتاح أو سر. مش هحفظها ولا هعملها مهارة.",
    detail: "credential-shaped value in the source file",
  };
}
