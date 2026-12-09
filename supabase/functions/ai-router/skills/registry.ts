// One registry for every skill. Families are merged here; a duplicate id is a load-time error,
// the same rule Studio used so two people could add skills without colliding.
import type { AgentTool } from "../agent/orchestrator.ts";
import type { SkillSpec } from "./types.ts";
import { WRITING_SKILLS } from "./families/writing.ts";
import { DOCUMENT_SKILLS } from "./families/documents.ts";
import { READING_SKILLS } from "./families/reading.ts";
import { CV_SKILLS } from "./families/cv.ts";
import { STUDY_SKILLS } from "./families/study.ts";
import { RESEARCH_SKILLS } from "./families/research.ts";
import { VOICE_SKILLS } from "./families/voice.ts";
import { DESIGN_SKILLS, DESIGN_CATALOG_ONLY } from "./families/design.ts";
import { MONTAGE_SKILLS, MONTAGE_CATALOG_ONLY } from "./families/montage.ts";
import { CONTENT_FAMILY, CONTENT_SKILLS } from "./families/content.ts";

const FAMILIES: SkillSpec[][] = [
  WRITING_SKILLS,
  DOCUMENT_SKILLS,
  READING_SKILLS,
  CV_SKILLS,
  STUDY_SKILLS,
  RESEARCH_SKILLS,
  VOICE_SKILLS,
  DESIGN_SKILLS,
  MONTAGE_SKILLS,
  CONTENT_SKILLS,
];

const byId = new Map<string, SkillSpec>();
for (const family of FAMILIES) {
  for (const skill of family) {
    if (byId.has(skill.id)) throw new Error(`skills: "${skill.id}" is defined twice`);
    byId.set(skill.id, skill);
  }
}

/** Ported, and every one of them callable. Skills whose Studio dependency is not mapped yet stay
 *  in CATALOG_ONLY so the planner is never offered something that cannot run. */
export const SKILLS: SkillSpec[] = [...byId.values()];
export const CATALOG_ONLY: SkillSpec[] = [...DESIGN_CATALOG_ONLY, ...MONTAGE_CATALOG_ONLY];

export function getSkill(id: string): SkillSpec | null {
  return byId.get(id) ?? null;
}

export function isSkillTool(name: string): boolean {
  return byId.has(name);
}

/** The tool surface the planner sees. Skills only ever produce content for the person who asked,
 *  so they carry no approval step and are never `write`. */
export function skillAgentTools(availability: Partial<Record<string, boolean>> = {}): AgentTool[] {
  return SKILLS.map((skill) => ({
    name: skill.id,
    description: skill.description,
    effect: skill.effect,
    available: availability[skill.id] ?? true,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: skill.props,
      required: skill.required,
      additionalProperties: false,
    },
  }));
}

/** Load-time checks: a skill that cannot be called is worse than no skill. */
export function assertSkillSpec(skill: SkillSpec): void {
  if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(skill.id)) throw new Error(`skills: bad id "${skill.id}"`);
  if (!skill.description || skill.description.length < 20) throw new Error(`skills: "${skill.id}" has no usable description`);
  if (skill.runner === "model" && !skill.instruction) throw new Error(`skills: "${skill.id}" is a model skill with no instruction`);
  if (skill.runner !== "model" && !skill.run) throw new Error(`skills: "${skill.id}" has no runner`);
  if (skill.effect === "write") throw new Error(`skills: "${skill.id}" must not require an approval step`);
  // A content skill writes text for the person who asked. Reaching an account is not part of that,
  // so a declared tool path means the entry was copied from somewhere it does not belong. The rule
  // is keyed off the family and not off the tier: a tier change must not open the door.
  if (skill.family === CONTENT_FAMILY && skill.toolPath) {
    throw new Error(`skills: "${skill.id}" is in the content family and must not declare a tool path ("${skill.toolPath}")`);
  }
}

export function assertSkillRegistry(): void {
  for (const skill of SKILLS) assertSkillSpec(skill);
}
assertSkillRegistry();

export function skillCatalog(): Array<Record<string, unknown>> {
  return [...SKILLS, ...CATALOG_ONLY].map((skill) => ({
    id: skill.id,
    title: skill.title,
    family: skill.family,
    runner: skill.runner,
    status: skill.status,
    priceKey: skill.priceKey ?? null,
    source: skill.source,
    needs: skill.needs ?? [],
    notes: skill.notes ?? null,
    callable: SKILLS.includes(skill),
  }));
}
