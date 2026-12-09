// supabase/functions/ai-router/agent/live_skills.ts
//
// The one place the staged loop meets the skill registry. Three rules live here:
//
//   1. The loop only ever sees live skills. A skill that is catalog-only (needs a key, a table or a
//      bucket this platform has not mapped) is not offered to the planner and cannot be run by id,
//      even if the model names it anyway.
//   2. The loop does not run a skill itself and keeps no table of calls it is allowed to make. It
//      calls the registry's own runner, which calls the family's own `run`, so every connection,
//      every tool slug and every allowlist stays inside the family that owns it.
//   3. How far a call may go is the family's decision, read from the spec it declared and passed
//      through unchanged. Nothing here widens it: an unknown or missing declaration is treated as
//      needing his approval, never as free to run.
//
// Nothing else in the loop imports the registry, so when the catalog gate lands (a skill that has
// not passed its own test is blocked at load time) this file is the only one that changes:
// `live()` reads the gate's live set instead of SKILLS.

import { CATALOG_ONLY, SKILLS } from "../skills/registry.ts";
import { runSkill } from "../skills/runner.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";
import type { LiveSkill, SkillSurface, SkillTier } from "./staged_loop.ts";

/**
 * What a family declares on its own specs. Read structurally, so this file compiles against a
 * registry that does not declare these fields yet and picks them up the moment a family does.
 * Gmail declares `requiresApproval` per tier, calendar and drive the same, GitHub also declares a
 * `tier`; base skills declare neither and only ever produce content, so they are `read`.
 */
interface FamilyDeclaration {
  effect?: "read" | "write";
  requiresApproval?: boolean;
  toolPath?: string;
  tier?: string;
}

/** Tiers that mean "prepare it, then wait for him": the family's own words for a write. */
const ASK_TIERS = new Set(["approve", "propose", "draft", "modify", "send"]);
/** Tiers that mean "this is his to do, not the loop's". */
const HAND_BACK_TIERS = new Set(["hand_back", "handback", "hand-back"]);
/** Tiers that mean "run it": only these, plus a read effect with nothing declared. */
const ACT_TIERS = new Set(["act", "read"]);

/**
 * The family's declaration, mapped onto the loop's three outcomes and never widened. A missing or
 * unrecognised declaration is `ask`, and a `write` effect is always `ask` even if a tier says
 * otherwise: the loop stops for him rather than assuming a call is safe. (No family declares a
 * write it may act on alone, so this never narrows a reviewed surface.)
 */
export function declaredTier(spec: FamilyDeclaration): SkillTier {
  const tier = typeof spec.tier === "string" ? spec.tier.trim().toLowerCase() : "";
  if (HAND_BACK_TIERS.has(tier)) return "hand_back";
  if (spec.requiresApproval === true) return "ask";
  if (ASK_TIERS.has(tier)) return "ask";
  if (spec.effect === "write") return "ask";
  if (ACT_TIERS.has(tier)) return "act";
  if (tier) return "ask";
  // Nothing declared: a base skill only ever produces content for the person who asked.
  return spec.effect === "read" ? "act" : "ask";
}

export function liveSkillFromSpec(spec: {
  id: string;
  description: string;
  effect?: "read" | "write";
  requiresApproval?: boolean;
  toolPath?: string;
  tier?: string;
  props?: Record<string, unknown>;
  required?: string[];
}): LiveSkill {
  const required = new Set(Array.isArray(spec.required) ? spec.required : []);
  const props = spec.props && typeof spec.props === "object" ? spec.props : {};
  const fields = Object.entries(props).slice(0, 8).map(([name, value]) => {
    const declared = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    return {
      name,
      type: typeof declared.type === "string" ? declared.type : "string",
      required: required.has(name),
      description: typeof declared.description === "string" ? declared.description.slice(0, 120) : undefined,
    };
  });
  return {
    id: spec.id,
    description: spec.description,
    effect: spec.effect === "write" ? "write" : "read",
    tier: declaredTier(spec),
    toolPath: typeof spec.toolPath === "string" && spec.toolPath.length > 0 ? spec.toolPath : undefined,
    ...(fields.length > 0 ? { fields } : {}),
  };
}

/** The skills the planner may see: callable today, with no extra credential and no missing table. */
export function liveSkills(): LiveSkill[] {
  return SKILLS.map((skill) => liveSkillFromSpec(skill as unknown as Parameters<typeof liveSkillFromSpec>[0]));
}

/** Kept for the catalog screen and for tests: present in the code, not runnable yet. */
export function blockedSkills(): LiveSkill[] {
  return CATALOG_ONLY.map((skill) => liveSkillFromSpec(skill as unknown as Parameters<typeof liveSkillFromSpec>[0]));
}

/**
 * The loop's whole view of the skill layer: which ids exist, and one way to run one. `run` is the
 * registry's runner, so the family's own executor and its own allowlist decide what happens inside;
 * this file only refuses ids the loop was never offered.
 */
export function createLiveSkillSurface(ctx: SkillContext): SkillSurface {
  const live = new Map(liveSkills().map((skill) => [skill.id, skill]));
  return {
    live: () => [...live.values()],
    async run(id: string, input: Record<string, unknown>): Promise<SkillResult> {
      if (!live.has(id)) {
        return {
          ok: false,
          text: `المهارة ${id} مش متاحة على الحساب ده دلوقتي، فما اتنفّذش حاجة.`,
          refused: "not_live",
        };
      }
      return await runSkill(id, input, ctx);
    },
  };
}
