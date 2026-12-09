// The Gmail family as registry entries. Reads are `read`; everything else is `write` and carries an
// approval step, so it only loads, and only runs, behind the gates in run.ts.
import type { SkillSpec } from "../types.ts";
import { fail } from "../types.ts";
import { gmailExecutorFor } from "./executor.ts";
import { runGmailSkill } from "./run.ts";
import { GMAIL_SKILLS } from "./skills.ts";

export const GMAIL_SKILL_SPECS: SkillSpec[] = GMAIL_SKILLS.map((skill) => ({
  id: skill.id,
  title: skill.title,
  family: "gmail",
  description: skill.description,
  runner: "job",
  effect: skill.tier === "read" ? "read" : "write",
  requiresApproval: skill.tier !== "read",
  toolPath: skill.tier === "draft" && skill.id === "gmail.forward_as_draft"
    ? "composio GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID, then GMAIL_CREATE_EMAIL_DRAFT"
    : `composio ${skill.toolSlug}`,
  props: skill.props,
  required: skill.required,
  source: "skills/gmail/skills.ts",
  status: "ported",
  run: async (input, ctx) => {
    let execute;
    try {
      execute = await gmailExecutorFor(ctx.supabase);
    } catch {
      return fail("ربط جيميل غير مهيأ على الخادم الآن. لم يتم أي شيء.", "composio_unavailable");
    }
    const out = await runGmailSkill(skill.id, input, { userId: ctx.userId, execute, approval: ctx.approval, log: ctx.log });
    return {
      ok: out.ok,
      text: out.text,
      data: out.needsUser ? { needsUser: out.needsUser, result: out.data } : out.data,
      refused: out.refused,
    };
  },
}));
