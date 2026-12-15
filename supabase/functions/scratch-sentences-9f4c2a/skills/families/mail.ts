// Mail watch: the person states a rule in conversation, and the checker does the rest.
//
// The rule itself is a row; the reading happens on the scheduler's tick, not here. These skills only
// state, list and switch rules, so nothing in a chat turn ever touches the mailbox.
import { int, str, fail, type SkillContext, type SkillSpec } from "../types.ts";

export const MAIL_FAMILY = "mail";

interface MailRuleRow {
  id: string;
  name: string;
  watch_kind: string;
  watch_value: string | null;
  action: string;
  state: string;
  cadence_minutes: number;
  last_status: string | null;
  last_note: string | null;
  last_checked_at: string | null;
}

export interface MailClient {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
}

const KINDS = ["sender", "subject", "label", "any"] as const;
const ACTIONS = ["tell", "summarise", "draft"] as const;

export function ruleWord(rule: MailRuleRow): string {
  const value = (rule.watch_value ?? "").trim();
  if (rule.watch_kind === "any") return "أي إيميل جديد";
  if (rule.watch_kind === "sender") return `أي إيميل من ${value}`;
  if (rule.watch_kind === "subject") return `أي إيميل فيه «${value}» في الموضوع`;
  if (rule.watch_kind === "label") return `أي إيميل عليه تصنيف «${value}»`;
  return value;
}

export function actionWord(action: string): string {
  if (action === "summarise") return "ألخّصه";
  if (action === "draft") return "أجهّز رد";
  return "أقولك";
}

export function ruleLines(rules: MailRuleRow[]): string {
  return rules
    .map((rule, index) => {
      const state = rule.state === "active" ? "شغالة" : "موقوفة";
      const every = `كل ${Number(rule.cadence_minutes ?? 10)} دقيقة`;
      const last = rule.last_status && rule.last_status !== "ok"
        ? `\n   آخر مرة: ${rule.last_status === "no_connection" ? "البريد مش موصول" : "القراءة فشلت"}${rule.last_note ? ` (${rule.last_note.slice(0, 80)})` : ""}`
        : "";
      return `${index + 1}. ${rule.name} — ${state} · ${ruleWord(rule)} · ${actionWord(rule.action)} · ${every}${last}`;
    })
    .join("\n");
}

function normalize(value: string): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export async function findRule(
  client: MailClient,
  userId: string,
  reference: string,
): Promise<{ rule: MailRuleRow | null; candidates: MailRuleRow[] }> {
  const { data, error } = await client.rpc("suly_mail_rules_for", { p_user_id: userId });
  if (error) throw new Error(error.message || "rules_unavailable");
  const rules = (Array.isArray(data) ? data : []) as MailRuleRow[];
  const ref = normalize(reference);
  if (!ref) return { rule: null, candidates: [] };
  const byId = rules.find((rule) => rule.id === reference.trim());
  if (byId) return { rule: byId, candidates: [] };
  const exact = rules.filter((rule) => normalize(rule.name) === ref);
  if (exact.length === 1) return { rule: exact[0], candidates: [] };
  const partial = rules.filter((rule) => normalize(rule.name).includes(ref));
  if (partial.length === 1) return { rule: partial[0], candidates: [] };
  return { rule: null, candidates: exact.length > 1 ? exact : partial };
}

export const MAIL_SKILLS: SkillSpec[] = [
  {
    id: "mail.watch",
    title: "مراقبة البريد بقاعدة",
    family: MAIL_FAMILY,
    description:
      "أنشئ قاعدة مراقبة على بريد المستخدم: راقب مرسل أو موضوع أو تصنيف، ولما يوصل إيميل مطابق قولّي أو لخّصه أو جهّز رد. استخدمها لما يقول «راقب لي أي إيميل من…»، «لو وصل إيميل فيه…»، «تابع بريدي». القراءة فقط؛ مفيش إرسال ولا حذف ولا تصنيف.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      name: str("اسم قصير للقاعدة بالمصري، زي «إيميلات شركات التوظيف»."),
      watch_kind: str("واحد من: sender (مرسل)، subject (كلمة في الموضوع)، label (تصنيف)، any (أي إيميل جديد)."),
      watch_value: str("القيمة اللي تتراقب: إيميل أو دومين للمرسل، أو كلمة الموضوع، أو اسم التصنيف. مش مطلوبة لو any."),
      action: str("واحد من: tell (قولّي)، summarise (لخّصه)، draft (جهّز رد). الافتراضي tell."),
      cadence_minutes: int("كل كام دقيقة تفحص، من 5 لـ 1440. الافتراضي 10."),
    },
    required: ["name", "watch_kind"],
    source: "native: supabase/migrations/20261213040000_mail_watch_rules.sql",
    status: "native",
    needs: ["mail watch migration applied"],
    run: async (input, ctx) => {
      const name = String(input.name ?? "").trim();
      const kind = String(input.watch_kind ?? "").trim().toLowerCase();
      const action = String(input.action ?? "tell").trim().toLowerCase() || "tell";
      const value = String(input.watch_value ?? "").trim();
      const cadence = Number(input.cadence_minutes ?? 10) || 10;
      if (!name) return fail("محتاج اسم للقاعدة الأول.", "name_required");
      if (!(KINDS as readonly string[]).includes(kind)) {
        return fail("نوع المراقبة لازم يكون: مرسل، موضوع، تصنيف، أو أي إيميل.", "bad_kind");
      }
      if (!(ACTIONS as readonly string[]).includes(action)) {
        return fail("المطلوب لما يوصل إيميل لازم يكون: أقولك، ألخّصه، أو أجهّز رد.", "bad_action");
      }
      if (kind !== "any" && !value) {
        return fail("قولي أراقب إيه بالظبط: إيميل المرسل أو الدومين، أو الكلمة في الموضوع، أو اسم التصنيف.", "value_required");
      }
      const { data, error } = await (ctx.supabase as MailClient).rpc("suly_mail_rule_create_for", {
        p_user_id: ctx.userId,
        p_name: name,
        p_watch_kind: kind,
        p_watch_value: kind === "any" ? null : value,
        p_action: action,
        p_cadence_minutes: Math.min(1440, Math.max(5, Math.round(cadence))),
      });
      if (error) return fail("مقدرتش أحفظ القاعدة دلوقتي. جرّب تاني بعد شوية.", "create_failed");
      const rule = (Array.isArray(data) ? data[0] : data) as MailRuleRow | null;
      if (!rule?.id) return fail("مقدرتش أحفظ القاعدة دلوقتي. جرّب تاني بعد شوية.", "create_failed");
      return {
        ok: true,
        text: `تمام، بقت تراقب: ${ruleWord(rule)} — ${actionWord(rule.action)}، كل ${rule.cadence_minutes} دقيقة.\nالمراقبة قراءة بس: مش هبعت ولا أحذف ولا أصنّف حاجة. ولما تلاقي إيميل مطابق هقولك وأستنى كلمتك.`,
        data: { rule },
      };
    },
  },
  {
    id: "mail.rules",
    title: "قواعد مراقبة البريد",
    family: MAIL_FAMILY,
    description:
      "اعرض قواعد مراقبة البريد عند المستخدم وحالتها وآخر نتيجة لكل واحدة. استخدمها لما يسأل «بتراقب إيه في بريدي» أو «إيه القواعد الشغالة».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213040000_mail_watch_rules.sql",
    status: "native",
    needs: ["mail watch migration applied"],
    run: async (_input, ctx) => {
      try {
        const { data, error } = await (ctx.supabase as MailClient).rpc("suly_mail_rules_for", { p_user_id: ctx.userId });
        if (error) return fail("مقدرتش أقرأ القواعد دلوقتي. جرّب تاني بعد شوية.", "list_failed");
        const rules = (Array.isArray(data) ? data : []) as MailRuleRow[];
        if (!rules.length) {
          return { ok: true, text: "مفيش قواعد مراقبة لحد دلوقتي. قولي عايز أراقب إيه في بريدك وأنا أظبطها.", data: { rules } };
        }
        return { ok: true, text: `قواعد المراقبة (${rules.length}):\n${ruleLines(rules)}`, data: { rules } };
      } catch {
        return fail("مقدرتش أقرأ القواعد دلوقتي. جرّب تاني بعد شوية.", "list_failed");
      }
    },
  },
  {
    id: "mail.watch_state",
    title: "تشغيل أو إيقاف قاعدة مراقبة",
    family: MAIL_FAMILY,
    description:
      "شغّل أو وقّف قاعدة مراقبة موجودة. استخدمها لما يقول «وقّف مراقبة كذا» أو «شغّلها تاني». مش بتحذف القاعدة.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      rule: str("اسم القاعدة زي ما المستخدم قاله، أو رقمها."),
      state: str("active (شغالة) أو paused (موقوفة)."),
    },
    required: ["rule", "state"],
    source: "native: supabase/migrations/20261213040000_mail_watch_rules.sql",
    status: "native",
    needs: ["mail watch migration applied"],
    run: async (input, ctx) => {
      const state = String(input.state ?? "").trim().toLowerCase();
      if (!["active", "paused"].includes(state)) {
        return fail("الحالة لازم تكون: شغالة أو موقوفة.", "bad_state");
      }
      try {
        const { rule, candidates } = await findRule(ctx.supabase as MailClient, ctx.userId, String(input.rule ?? ""));
        if (!rule) {
          if (candidates.length > 1) {
            return fail(`فيه أكتر من قاعدة بالاسم ده: ${candidates.map((row) => row.name).join(" · ")}. قولي أنهي واحدة.`, "ambiguous");
          }
          return fail("مفيش قاعدة بالاسم ده عندك.", "not_found");
        }
        const { data, error } = await (ctx.supabase as MailClient).rpc("suly_mail_rule_state_for", {
          p_user_id: ctx.userId,
          p_rule_id: rule.id,
          p_state: state,
        });
        if (error) return fail("مقدرتش أغيّر حالة القاعدة دلوقتي. جرّب تاني بعد شوية.", "state_failed");
        const updated = (Array.isArray(data) ? data[0] : data) as MailRuleRow | null;
        if (!updated) return fail("مقدرتش أغيّر حالة القاعدة دلوقتي. جرّب تاني بعد شوية.", "state_failed");
        return {
          ok: true,
          text: updated.state === "active"
            ? `«${updated.name}» بقت شغالة، وهبدأ أقرأ من مكاني.`
            : `«${updated.name}» اتوقفت. مش هقرأ بريدك لحد ما ترجعها.`,
          data: { rule: updated },
        };
      } catch {
        return fail("مقدرتش أوصل للقواعد دلوقتي. جرّب تاني بعد شوية.", "rules_unavailable");
      }
    },
  },
];
