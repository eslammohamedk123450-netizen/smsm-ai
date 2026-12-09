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

/** The tool surface the planner sees. Registered skills only. */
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
  for (const skill of SKILLS) {
    if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(skill.id)) throw new Error(`skills: bad id "${skill.id}"`);
    if (!skill.description || skill.description.length < 20) throw new Error(`skills: "${skill.id}" has no usable description`);
    if (skill.runner === "model" && !skill.instruction) throw new Error(`skills: "${skill.id}" is a model skill with no instruction`);
    if (skill.runner !== "model" && !skill.run) throw new Error(`skills: "${skill.id}" has no runner`);
    if (skill.effect === "write") throw new Error(`skills: "${skill.id}" must not require an approval step`);
    if (!verified.has(skill.id)) throw new Error(`skills: "${skill.id}" is registered without a passing test`);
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
