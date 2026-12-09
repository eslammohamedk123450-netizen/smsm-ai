// supabase/functions/ai-router/agent/live_skills.ts
//
// The one place the staged loop meets the skill registry. Two rules live here:
//
//   1. The loop only ever sees live skills. A skill that is catalog-only (needs a key, a table or a
//      bucket this platform has not mapped) is not offered to the planner and cannot be run by id,
//      even if the model names it anyway.
//   2. Nothing else in the loop imports the registry, so when the catalog gate lands (a skill that
//      has not passed its own test is blocked at load time) this file is the only one that changes:
//      `live()` reads the gate's live set instead of SKILLS.

import { CATALOG_ONLY, SKILLS } from "../skills/registry.ts";
import { runSkill } from "../skills/runner.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";
import type { LiveSkill, SkillSurface } from "./staged_loop.ts";

/** The skills the planner may see: callable today, with no extra credential and no missing table. */
export function liveSkills(): LiveSkill[] {
  return SKILLS.map((skill) => ({ id: skill.id, description: skill.description }));
}

/** Kept for the catalog screen and for tests: present in the code, not runnable yet. */
export function blockedSkills(): LiveSkill[] {
  return CATALOG_ONLY.map((skill) => ({ id: skill.id, description: skill.description }));
}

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
