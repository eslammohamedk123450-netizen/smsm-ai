// Supabase: the person's own projects, read with the OAuth grant he gave by pressing a button.
//
// Two read skills and nothing else. The Management API can create projects, run SQL and delete
// things; none of that is here. The grant he approves is a read grant, and a write decision would be
// a separate scope and a separate ask.
import { fail, type SkillResult, type SkillSpec } from "../types.ts";
import {
  listOrganizations,
  listProjects,
  SupabaseError,
  type SupabaseContext,
  type SupabaseProject,
} from "../lib/supabase_rest.ts";

const NOT_CONNECTED =
  "محتاج نربط Supabase الأول. من صفحة الاتصالات، اضغط «اربط Supabase» ووافق على الشاشة اللي هتفتح، وبعدها أقرأ مشاريعك على طول.";
const TOKEN_REFUSED =
  "Supabase رفض الإذن: يا إما اتلغى من عندك، يا إما مش معاه صلاحية قراءة المشاريع. اضغط «اربط Supabase» تاني وأنا أقرأ على طول.";
const RATE_LIMITED = "Supabase طالب أهدى شوية دلوقتي (حد الطلبات). جرّب بعد دقيقة وأنا أقرأ.";
const REQUEST_FAILED = "Supabase مش راضي يرد دلوقتي، فما قريتش حاجة. جرّب تاني بعد شوية.";

function refusal(error: unknown): SkillResult {
  if (error instanceof SupabaseError) {
    if (error.failure === "not_connected") return fail(NOT_CONNECTED, "not_connected");
    if (error.failure === "token_refused") return fail(TOKEN_REFUSED, "token_refused");
    if (error.failure === "rate_limited") return fail(RATE_LIMITED, "rate_limited");
  }
  return fail(REQUEST_FAILED, "request_failed");
}

/** The status Supabase reports, in his words rather than in the API's enum. */
const STATUS_LABEL: Record<string, string> = {
  ACTIVE_HEALTHY: "شغال",
  ACTIVE_UNHEALTHY: "شغال بس فيه مشكلة صحية",
  INACTIVE: "واقف",
  COMING_UP: "بيقوم",
  GOING_DOWN: "بينزل",
  PAUSING: "بيتوقف",
  RESTORING: "بيسترجع",
  UPGRADING: "بيتحدث",
  RESIZING: "بيتوسع",
  RESTARTING: "بيعيد التشغيل",
  INIT_FAILED: "فشل التهيئة",
  PAUSE_FAILED: "فشل الإيقاف",
  RESTORE_FAILED: "فشل الاسترجاع",
  REMOVED: "اتشال",
  UNKNOWN: "حالة غير معروفة",
};

function projectLine(project: SupabaseProject): string {
  const state = STATUS_LABEL[project.status] ?? project.status;
  const region = project.region ? ` — ${project.region}` : "";
  return `- ${project.name} (${project.ref}) — ${state}${region}`;
}

export const SUPABASE_SKILLS: SkillSpec[] = [
  {
    id: "supabase.list_projects",
    title: "مشاريع Supabase",
    family: "supabase",
    description:
      "يعرض مشاريع Supabase اللي على حساب المستخدم وحالة كل واحد ومنطقته. استخدمها لما يسأل عن مشاريعه أو عن حالة قاعدة بياناته.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "supabase/functions/ai-router/skills/lib/supabase_rest.ts#listProjects",
    status: "ported_needs_key",
    needs: ["a connected Supabase account"],
    notes: "قراءة فقط: بتقرأ أسماء المشاريع وحالتها، ومش بتنشئ ولا بتمسح ولا بتشغل SQL.",
    run: async (_input, ctx) => {
      try {
        const projects = await listProjects(ctx as SupabaseContext);
        return {
          ok: true,
          text: projects.length === 0
            ? "التوكن شغال، لكن مفيش مشاريع ظاهرة عليه. لو عندك مشروع على حساب تاني، التوكن لازم يكون من الحساب ده."
            : `عندك ${projects.length} مشروع على Supabase:\n${projects.map(projectLine).join("\n")}`,
          data: { projects },
        };
      } catch (error) {
        return refusal(error);
      }
    },
  },
  {
    id: "supabase.list_organizations",
    title: "منظمات Supabase",
    family: "supabase",
    description:
      "يعرض المنظمات (organizations) الموجودة على حساب Supabase بتاع المستخدم. استخدمها لما يسأل عن حساباته أو منظماته في Supabase.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "supabase/functions/ai-router/skills/lib/supabase_rest.ts#listOrganizations",
    status: "ported_needs_key",
    needs: ["a connected Supabase account"],
    notes: "قراءة فقط.",
    run: async (_input, ctx) => {
      try {
        const organizations = await listOrganizations(ctx as SupabaseContext);
        return {
          ok: true,
          text: organizations.length === 0
            ? "التوكن شغال، لكن مفيش منظمات ظاهرة عليه."
            : `عندك ${organizations.length} منظمة على Supabase:\n${organizations.map((organization) => `- ${organization.name} (${organization.slug})`).join("\n")}`,
          data: { organizations },
        };
      } catch (error) {
        return refusal(error);
      }
    },
  },
];

export const SUPABASE_SKILL_IDS = SUPABASE_SKILLS.map((skill) => skill.id);
