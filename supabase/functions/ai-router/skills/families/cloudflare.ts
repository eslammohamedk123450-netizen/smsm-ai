// Cloudflare: the person's own domains, read with the token he put in his vault.
//
// Three read skills and nothing else yet. A token scoped to read cannot change a zone, so these run
// alone; a DNS change or a cache purge would be a write skill with its own action key and its own
// approval, and it is not here until the reads have held on his real account.
//
// The token never appears in a result: `lib/cloudflare_rest.ts` puts it in the request header and
// this file only ever sees what Cloudflare answered.
import { fail, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";
import {
  CloudflareError,
  listDnsRecords,
  listZones,
  tokenStatus,
  zoneIdFor,
  type CloudflareContext,
} from "../lib/cloudflare_rest.ts";

const NOT_CONNECTED =
  "محتاج توكن Cloudflare في الخزنة الأول. أعملك رابط تحطه فيه مرة واحدة، وبعدها أقرأ نطاقاتك بنفسي من غير ما تكتبه في المحادثة.";
const TOKEN_REFUSED =
  "Cloudflare رفض التوكن: يا إما اتلغي، يا إما مش معاه صلاحية القراءة. اعمل توكن جديد بصلاحية Zone:Read و DNS:Read وحطه في الخزنة، وأنا أقرأ على طول.";
const REQUEST_FAILED = "Cloudflare مش راضي يرد دلوقتي، فما قريتش حاجة. جرّب تاني بعد شوية.";
const NO_ZONE = "محتاج اسم النطاق زي suly.cloud عشان أدور على سجلاته.";

function refusal(error: unknown): SkillResult {
  if (error instanceof CloudflareError) {
    if (error.failure === "not_connected") return fail(NOT_CONNECTED, "not_connected");
    if (error.failure === "token_refused") return fail(TOKEN_REFUSED, "token_refused");
  }
  return fail(REQUEST_FAILED, "request_failed");
}

function zoneLine(zone: { name: string; status: string | null; paused: boolean }): string {
  const state = zone.paused ? "موقوف" : zone.status === "active" ? "شغال" : zone.status ?? "حالة غير معروفة";
  return `- ${zone.name} — ${state}`;
}

export const CLOUDFLARE_SKILLS: SkillSpec[] = [
  {
    id: "cloudflare.token_status",
    title: "حالة توكن Cloudflare",
    family: "cloudflare",
    description:
      "يتأكد إن توكن Cloudflare المحفوظ في الخزنة شغال وصلاحياته مقبولة. استخدمها لما يسأل المستخدم إذا كان Cloudflare متصل ولا لأ.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "supabase/functions/ai-router/skills/lib/cloudflare_rest.ts#tokenStatus",
    status: "ported_needs_key",
    needs: ["a Cloudflare API token in the vault"],
    notes: "قراءة فقط: بتقرأ حالة التوكن نفسه، ومش بتلمس أي نطاق.",
    run: async (_input, ctx) => {
      try {
        const status = await tokenStatus(ctx as CloudflareContext);
        return {
          ok: true,
          text: status.status === "active" ? "توكن Cloudflare شغال ومقبول." : `Cloudflare رد بحالة ${status.status ?? "غير معروفة"} للتوكن.`,
          data: status,
        };
      } catch (error) {
        return refusal(error);
      }
    },
  },
  {
    id: "cloudflare.list_zones",
    title: "نطاقات Cloudflare",
    family: "cloudflare",
    description:
      "يعرض النطاقات (الدومينات) الموجودة على حساب Cloudflare بتاع المستخدم وحالتها. استخدمها لما يسأل عن نطاقاته أو يحب يعرف إيه المتصل.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "supabase/functions/ai-router/skills/lib/cloudflare_rest.ts#listZones",
    status: "ported_needs_key",
    needs: ["a Cloudflare API token in the vault"],
    notes: "قراءة فقط: بتقرأ أسماء النطاقات وحالتها، ومش بتغير أي إعداد.",
    run: async (_input, ctx) => {
      try {
        const zones = await listZones(ctx as CloudflareContext);
        return {
          ok: true,
          text: zones.length === 0
            ? "التوكن شغال، لكن مفيش نطاقات ظاهرة عليه. لو عندك نطاق على حساب تاني، التوكن لازم يكون من الحساب ده."
            : `عندك ${zones.length} نطاق على Cloudflare:\n${zones.map(zoneLine).join("\n")}`,
          data: { zones },
        };
      } catch (error) {
        return refusal(error);
      }
    },
  },
  {
    id: "cloudflare.dns_records",
    title: "سجلات DNS لنطاق",
    family: "cloudflare",
    description:
      "يقرأ سجلات DNS لنطاق معيّن على Cloudflare: النوع والاسم والقيمة وهل البروكسي شغال. استخدمها لما يسأل عن إعدادات نطاق أو عنوان بيسأل هو على فين.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: { zone: str("اسم النطاق زي suly.cloud") },
    required: ["zone"],
    source: "supabase/functions/ai-router/skills/lib/cloudflare_rest.ts#listDnsRecords",
    status: "ported_needs_key",
    needs: ["a Cloudflare API token in the vault"],
    notes: "قراءة فقط: بتعرض السجلات زي ما هي، ومش بتضيف ولا بتعدل ولا بتمسح.",
    run: async (input, ctx) => {
      const zone = String(input.zone ?? "").trim();
      if (!zone) return fail(NO_ZONE, "no_zone");
      try {
        const zoneId = await zoneIdFor(ctx as CloudflareContext, zone);
        if (!zoneId) return fail(`مفيش نطاق باسم «${zone}» على حساب Cloudflare المتصل.`, "zone_not_found");
        const records = await listDnsRecords(ctx as CloudflareContext, zoneId);
        const lines = records.slice(0, 40).map((record) =>
          `- ${record.type} ${record.name} → ${record.content}${record.proxied ? " (بروكسي)" : ""}`
        );
        return {
          ok: true,
          text: records.length === 0
            ? `نطاق ${zone} ملوش سجلات DNS ظاهرة.`
            : `سجلات ${zone}: ${records.length}\n${lines.join("\n")}${records.length > lines.length ? `\nو${records.length - lines.length} غيرهم.` : ""}`,
          data: { zone, records },
        };
      } catch (error) {
        return refusal(error);
      }
    },
  },
];

/** Kept for the test that asserts the family's slot and action do not drift from the transport. */
export const CLOUDFLARE_SKILL_IDS = CLOUDFLARE_SKILLS.map((skill) => skill.id);
export type { SkillContext };
