// Montage: the video engine. The renderer itself is ported verbatim (studio/montage/*), but the
// money and queue path is Studio's own (montage_jobs + profiles.credit_balance + a chained worker).
// This platform's credits live in a different table, so the queue is NOT wired here: charging for
// a render is a decision for the owner, not something to invent at 4am.
import { arr, str, fail, type SkillSpec } from "../types.ts";

const CAP_SHOT_SECONDS = 30;
const CAP_TOTAL_SECONDS = 60;

export interface MontagePlanInput {
  title?: string;
  timeline?: Array<{ type?: string; file?: string; seconds?: number; caption?: string }>;
  audio_mode?: string;
  transition_seconds?: number;
}

export function planMontage(input: MontagePlanInput) {
  const timeline = Array.isArray(input.timeline) ? input.timeline : [];
  const shots = timeline.map((item) => Number(item?.seconds) || 0);
  const transition = Number(input.transition_seconds);
  const transitionSeconds = Number.isFinite(transition) ? transition : 1;
  const total = shots.reduce((a, b) => a + b, 0) - transitionSeconds * Math.max(0, shots.length - 1);
  const problems: string[] = [];
  // A clip with no duration used to be counted as zero, which made a two-clip plan come out at -1
  // second and still pass. A plan the engine cannot render must never be reported as sound.
  const withoutDuration = shots.filter((seconds) => !Number.isFinite(seconds) || seconds <= 0).length;
  if (timeline.length < 1) problems.push("لا توجد مقاطع في الخطة.");
  if (timeline.length > 8) problems.push("الحد الأقصى 8 مقاطع.");
  if (withoutDuration > 0) problems.push(`${withoutDuration} مقطع بلا مدة صالحة بالثواني.`);
  if (shots.some((s) => s > CAP_SHOT_SECONDS)) problems.push(`كل مقطع لحد ${CAP_SHOT_SECONDS} ثانية.`);
  if (total > CAP_TOTAL_SECONDS + 0.01) problems.push(`الفيلم كله لحد ${CAP_TOTAL_SECONDS} ثانية.`);
  if (withoutDuration === 0 && total <= 0) problems.push("المدة النهائية صفر: راجع مدد المقاطع وانتقالاتها.");
  return { seconds: Math.round(total * 10) / 10, shots: timeline.length, problems };
}

export const MONTAGE_SKILLS: SkillSpec[] = [
  {
    id: "montage.plan",
    title: "خطة مونتاج",
    family: "montage",
    description:
      "يتحقق من خطة مونتاج (مقاطع ومدد وانتقالات) ويعيد المدة النهائية وحدود الأداة قبل أي تنفيذ. استخدمها عندما يطلب المستخدم مونتاج فيديو من مقاطع يحددها، قبل التنفيذ.",
    runner: "docgen",
    effect: "read",
    props: {
      title: str("عنوان الفيلم"),
      timeline: arr("المقاطع بالترتيب", {
        type: "object",
        required: ["type", "file", "seconds"],
        properties: {
          type: str("video أو image"),
          file: str("اسم الملف"),
          seconds: { type: "number", description: "مدة المقطع بالثواني" },
        },
      }),
    },
    required: ["timeline"],
    priceKey: "montage",
    source: "supabase/functions/montage/index.ts (quote validation)",
    status: "ported",
    run: async (input) => {
      const plan = planMontage(input as MontagePlanInput);
      if (plan.problems.length) {
        return fail(`الخطة لا تصلح للتنفيذ: ${plan.problems.join(" ")}`, "invalid_plan");
      }
      return {
        ok: true,
        text: `الخطة سليمة: ${plan.shots} مقطع، المدة النهائية ${plan.seconds} ثانية. تنفيذ المونتاج نفسه لسه مش موصول على الحساب ده، فمش هقدر أطلع الفيديو دلوقتي. لو عايز، جهّز الخطة وأنا أقولك أول ما التنفيذ يشتغل.`,
        data: plan,
      };
    },
  },
];

/** Catalogued but not registered until the queue and the Daytona key exist on this account. */
export const MONTAGE_CATALOG_ONLY: SkillSpec[] = [
  {
    id: "montage.render",
    title: "تنفيذ مونتاج",
    family: "montage",
    description: "ينفّذ مونتاج فيديو حقيقياً من المقاطع ويعيد ملف فيديو جاهز للمشاهدة.",
    runner: "job",
    effect: "read",
    props: {
      title: str("عنوان الفيلم"),
      timeline: arr("المقاطع", { type: "object" }),
    },
    required: ["timeline"],
    priceKey: "montage",
    source: "supabase/functions/montage/index.ts + montage-worker/index.ts + _shared/montage/*",
    status: "needs_adaptation",
    needs: [
      "the rendering engine connected to this account (it runs the montage snapshot today on another account)",
      "a render queue on this project's credit model (Studio used profiles.credit_balance)",
      "the montage + montage-worker functions deployed",
    ],
    notes: "Renderer code is ported verbatim and type-checked; only the queue and the charge are missing. A render is minutes long, so it must not run inside a request.",
  },
];
