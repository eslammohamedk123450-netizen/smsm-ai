// One registry for every skill, and the gate that decides what the planner may see.
//
// Families are merged in `all.ts`; this module applies `registry-gate.ts`, which only the runner
// writes, after a real test run. A skill whose test is missing or failing is not registered: the
// planner is never offered it, and the catalog shows it blocked with the reason.
//
// The gate is decided on the source tree. Inside the deployed bundle the code is minified, so the
// fingerprints in the gate cannot be recomputed there; `skills_verify.ts` and the runner check them
// on source instead, and the runtime trusts the id list.
import type { AgentTool } from "../agent/orchestrator.ts";
import { ALL_CATALOG_ONLY, ALL_SKILLS, getSpec } from "./all.ts";
import { SKILL_GATE } from "./registry-gate.ts";
import type { GateRefusal, RefusalReason } from "./gate.ts";
import { CONTENT_FAMILY } from "./families/content.ts";
import type { SkillSpec } from "./types.ts";
const verified = new Map(SKILL_GATE.verified.map((entry) => [entry.id, entry]));
const refusals = new Map<string, GateRefusal>(SKILL_GATE.refused.map((entry) => [entry.id, entry]));

/** Registered: tested, passing, and therefore offered to the planner. */
export const SKILLS: SkillSpec[] = ALL_SKILLS.filter((skill) => verified.has(skill.id));

/** Defined but not registered, with the reason. Nothing here reaches the planner. */
export const BLOCKED: Array<{ skill: SkillSpec; reason: RefusalReason; detail: string }> = ALL_SKILLS
  .filter((skill) => !verified.has(skill.id))
  .map((skill) => {
    const refusal = refusals.get(skill.id);
    return {
      skill,
      reason: refusal?.reason ?? "no_test",
      detail: refusal?.detail ?? "",
    };
  });

/** Not runnable here at all: the Studio dependency is not mapped yet. */
export const CATALOG_ONLY: SkillSpec[] = [...ALL_CATALOG_ONLY];

export function getSkill(id: string): SkillSpec | null {
  const spec = getSpec(id);
  return spec && verified.has(spec.id) ? spec : null;
}

export function isSkillTool(name: string): boolean {
  return verified.has(name);
}

export function refusalFor(id: string): GateRefusal | null {
  return refusals.get(id) ?? null;
}

/** The tool surface the planner sees: registered skills only. A `read` skill runs alone; a `write`
 *  skill reaches a system the person owns (their repository, their calendar, their files), so the
 *  loop stops it at a preview and it carries an approval step that no database row can switch off. */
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

/** Load-time checks: a skill that cannot be called is worse than no skill, and a gate that names a
 *  skill which no longer exists is a gate nobody can trust. */
export function assertSkillRegistry(): void {
  const known = new Set(ALL_SKILLS.map((skill) => skill.id));
  for (const entry of SKILL_GATE.verified) {
    if (!known.has(entry.id)) throw new Error(`skills: the gate registers "${entry.id}", which no family defines`);
  }
  for (const entry of SKILL_GATE.refused) {
    if (!known.has(entry.id)) throw new Error(`skills: the gate refuses "${entry.id}", which no family defines`);
  }
  for (const skill of SKILLS) assertSkillSpec(skill);
}

/** The per-skill load-time rules: what a spec must say about itself before the gate may register it.
 *  Run for every skill in the gate, and directly by a family test that proves one rule about one
 *  spec without having to register it. */
export function assertSkillSpec(skill: SkillSpec): void {
    // The content family writes text for the person who asked and reaches no account. Reaching one
    // is not part of that, so a declared tool path means the entry was copied from somewhere it
    // does not belong. Keyed off the family, not the tier: a tier change must not open the door.
    if (skill.family === CONTENT_FAMILY && skill.toolPath) {
      throw new Error(`skills: "${skill.id}" is in the content family and must not declare a tool path ("${skill.toolPath}")`);
    }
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
assertSkillRegistry();

export function skillCatalog(): Array<Record<string, unknown>> {
  return [
    ...SKILLS.map((skill) => row(skill, "live", null, "")),
    ...BLOCKED.map((entry) => row(entry.skill, "blocked", entry.reason, entry.detail)),
    ...CATALOG_ONLY.map((skill) => row(skill, "catalog_only", "needs_adaptation", "")),
  ];
}

function row(skill: SkillSpec, state: string, reason: string | null, detail: string) {
  return {
    id: skill.id,
    title: skill.title,
    family: skill.family,
    runner: skill.runner,
    status: skill.status,
    state,
    reason,
    detail,
    priceKey: skill.priceKey ?? null,
    source: skill.source,
    needs: skill.needs ?? [],
    notes: skill.notes ?? null,
    callable: state === "live",
  };
}
