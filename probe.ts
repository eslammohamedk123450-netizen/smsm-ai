import { FREE_SKILLS, MEDIA_SKILLS, OFFERED_SKILLS, offeredSkillIds, plannerSkillTools } from "./supabase/functions/ai-router/agent/skill_tools.ts";
import { SKILLS } from "./supabase/functions/ai-router/skills/registry.ts";
const offered = offeredSkillIds();
console.log("registered_skills:", SKILLS.length);
console.log("FREE_SKILLS:", FREE_SKILLS.length, "MEDIA_SKILLS:", MEDIA_SKILLS.length, "OFFERED_SKILLS:", OFFERED_SKILLS.length);
console.log("offered_and_runnable:", offered.length);
console.log("has_media_image_generate:", offered.includes("media.image_generate"));
console.log("offered_list:", offered.join(","));
for (const t of ["اكتب لي بوست", "اعمل لي صورة", "لخص المحاضرة", "اعمل لي سي في", "ترجم ده"]) {
  const tools = plannerSkillTools(t);
  console.log(`msg="${t}" -> ${tools.length}: ${tools.map((x:any)=>x.name).join(",")}`);
}
