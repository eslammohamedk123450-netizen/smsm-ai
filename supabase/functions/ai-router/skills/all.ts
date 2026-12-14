// Every skill the port defines, before the gate is applied.
//
// `registry.ts` applies the gate to this list; the runner in `verify/run.ts` reads it ungated,
// because a test that decides whether a skill may be registered has to be able to run that skill
// while it is still unregistered. Nothing else should import this module.
import type { SkillSpec } from "./types.ts";
import { WRITING_SKILLS } from "./families/writing.ts";
import { DOCUMENT_SKILLS } from "./families/documents.ts";
import { READING_SKILLS } from "./families/reading.ts";
import { CV_SKILLS } from "./families/cv.ts";
import { STUDY_SKILLS } from "./families/study.ts";
import { COURSE_SKILLS } from "./families/courses.ts";
import { LEARNING_SKILLS } from "./families/learning.ts";
import { RESEARCH_SKILLS } from "./families/research.ts";
import { VOICE_SKILLS } from "./families/voice.ts";
import { DESIGN_SKILLS } from "./families/design.ts";
import { MONTAGE_SKILLS } from "./families/montage.ts";
import { CONTENT_SKILLS } from "./families/content.ts";
import { SITE_SKILLS } from "./families/site.ts";
import { GITHUB_SKILLS } from "./families/github.ts";
import { CLOUDFLARE_SKILLS } from "./families/cloudflare.ts";
import { SUPABASE_SKILLS } from "./families/supabase.ts";
import { GMAIL_SKILL_SPECS } from "./gmail/family.ts";
import { CALENDAR_SKILLS } from "./families/calendar.ts";
import { DRIVE_SKILLS } from "./families/drive.ts";
import { VAULT_SKILLS } from "./families/vault.ts";
import { MEDIA_SKILLS } from "./families/media.ts";
import { TASK_SKILLS } from "./families/tasks.ts";
import { MAIL_SKILLS } from "./families/mail.ts";
import { DEVICE_SKILLS } from "./families/device.ts";
import { GOALS_SKILLS } from "./families/goals.ts";
import { MENA_SKILLS } from "./families/mena.ts";
import { UX_COPY_SKILLS } from "./families/ux_copy.ts";
import { SITE_CRAFT_SKILLS } from "./families/site_craft.ts";
import { PRODUCT_SKILLS } from "./families/product.ts";
import { MOBILE_SKILLS } from "./families/mobile.ts";
import { CRAFT_SKILLS } from "./families/craft.ts";
import { OPS_SKILLS } from "./families/ops.ts";
import { DECK_SKILLS } from "./families/deck.ts";
import { TEACH_SKILLS } from "./families/teach.ts";
import { COMPANY_SKILLS } from "./families/company.ts";
import { INVITE_SKILLS } from "./families/invites.ts";
import { CONTRIBUTION_SKILLS } from "./families/contributions.ts";

const FAMILIES: SkillSpec[][] = [
  WRITING_SKILLS,
  DOCUMENT_SKILLS,
  READING_SKILLS,
  CV_SKILLS,
  STUDY_SKILLS,
  COURSE_SKILLS,
  LEARNING_SKILLS,
  RESEARCH_SKILLS,
  VOICE_SKILLS,
  DESIGN_SKILLS,
  MONTAGE_SKILLS,
  CONTENT_SKILLS,
  SITE_SKILLS,
  GITHUB_SKILLS,
  CLOUDFLARE_SKILLS,
  SUPABASE_SKILLS,
  GMAIL_SKILL_SPECS,
  CALENDAR_SKILLS,
  DRIVE_SKILLS,
  VAULT_SKILLS,
  MEDIA_SKILLS,
  TASK_SKILLS,
  MAIL_SKILLS,
  DEVICE_SKILLS,
  GOALS_SKILLS,
  MENA_SKILLS,
  UX_COPY_SKILLS,
  SITE_CRAFT_SKILLS,
  PRODUCT_SKILLS,
  MOBILE_SKILLS,
  CRAFT_SKILLS,
  OPS_SKILLS,
  DECK_SKILLS,
  TEACH_SKILLS,
  COMPANY_SKILLS,
  INVITE_SKILLS,
  CONTRIBUTION_SKILLS,
];

const byId = new Map<string, SkillSpec>();
for (const family of FAMILIES) {
  for (const skill of family) {
    if (byId.has(skill.id)) throw new Error(`skills: "${skill.id}" is defined twice`);
    byId.set(skill.id, skill);
  }
}

/** Skills that claim to be runnable here. Each one has to pass its tests before the planner sees it. */
export const ALL_SKILLS: SkillSpec[] = [...byId.values()];

/**
 * Skills whose Studio dependency is not mapped yet: they cannot run at all, tested or not.
 *
 * Empty on purpose. The four entries that lived here - site.publish, design.website,
 * media.video_generate and montage.render - pointed at edge functions that never came across in this
 * tree, and a test would not have made any of them run; it would only have made the gate say yes.
 * They come back with their workers, not before.
 */
export const ALL_CATALOG_ONLY: SkillSpec[] = [];

/** Every skill the port defines, callable or not. */
export const ALL_SPECS: SkillSpec[] = [...ALL_SKILLS];

export function getSpec(id: string): SkillSpec | null {
  return byId.get(id) ?? null;
}

export function catalogOnlySpec(id: string): SkillSpec | null {
  return ALL_CATALOG_ONLY.find((skill) => skill.id === id) ?? null;
}
