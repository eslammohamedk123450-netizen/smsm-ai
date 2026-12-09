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
import { GMAIL_SKILL_SPECS } from "./gmail/family.ts";
import { MONTAGE_SKILLS, MONTAGE_CATALOG_ONLY } from "./families/montage.ts";
import { GITHUB_SKILLS } from "./families/github.ts";
import { CALENDAR_SKILLS } from "./families/calendar.ts";
import { DRIVE_SKILLS } from "./families/drive.ts";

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
  GITHUB_SKILLS,
  GMAIL_SKILL_SPECS,
  CALENDAR_SKILLS,
  DRIVE_SKILLS,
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

/** The tool surface the planner sees. A `read` skill runs alone; a `write` skill reaches a system
 *  the person owns (their repository, their calendar, their files), so the loop stops it at a
 *  preview and it carries an approval step that no database row can switch off. */
export function skillAgentTools(availability: Partial<Record<string, boolean>> = {}): AgentTool[] {
  return SKILLS.map((skill) => ({
    name: skill.id,
    description: skill.description,
    effect: skill.effect,
    available: availability[skill.id] ?? true,
    requiresApproval: skill.effect === "write",
    inputSchema: {
      type: "object",
      properties: skill.props,
      required: skill.required,
      additionalProperties: false,
    },
  }));
}

/** Load-time checks: a skill that cannot be called is worse than no skill. */
export function assertSkillRegistry(): void {
  for (const skill of SKILLS) {
    if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(skill.id)) throw new Error(`skills: bad id "${skill.id}"`);
    if (!skill.description || skill.description.length < 20) throw new Error(`skills: "${skill.id}" has no usable description`);
    if (skill.runner === "model" && !skill.instruction) throw new Error(`skills: "${skill.id}" is a model skill with no instruction`);
    if (skill.runner !== "model" && !skill.run) throw new Error(`skills: "${skill.id}" has no runner`);
    // A skill that changes something outside this app must say it is approval-gated; a read skill
    // must not carry an approval step it does not need.
    if (skill.effect === "write" && skill.requiresApproval !== true) {
      throw new Error(`skills: "${skill.id}" writes and must be approval-gated`);
    }
    if (skill.effect === "read" && skill.requiresApproval === true) {
      throw new Error(`skills: "${skill.id}" reads and must not require approval`);
    }
    // A skill that names an outside call must also say how far it may go, and a skill that hands
    // work back must not name a call at all: there is nothing for it to run.
    if (skill.toolPath && !skill.tier) throw new Error(`skills: "${skill.id}" reaches a tool with no tier`);
    if (skill.tier === "hand_back" && skill.toolPath) {
      throw new Error(`skills: "${skill.id}" hands work back and must not name a tool`);
    }
    if (skill.tier === "hand_back" && skill.effect !== "read") {
      throw new Error(`skills: "${skill.id}" hands work back and must be read`);
    }
    if (skill.tier === "act" && skill.effect !== "read") {
      throw new Error(`skills: "${skill.id}" acts alone and must be read`);
    }
    if (skill.tier === "approve" && skill.requiresApproval !== true) {
      throw new Error(`skills: "${skill.id}" is an approve tier with no approval step`);
    }
  }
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
