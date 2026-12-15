// Vault: the person's own secret vault, reached through the server module that owns it.
//
// Three skills, all `read` in the skill layer's sense: none of them reaches an outside
// system. They read metadata, mint a single-use capture link, and ask for permission to use
// one secret for one action. None of them can hand a stored value to anyone - the vault has
// no client-callable function that returns one - so there is nothing here to leak into a
// model's context.
//
// The two link skills exist because a secret should never be typed into a chat: the user
// opens a short-lived link, answers or pastes there, and the value goes straight into
// Supabase Vault. What comes back to the planner is a URL and a status, never a credential.
//
// The input contract is not written twice: `_shared/user_vault.ts` declares the three tools
// and their schemas, and a test here fails if this family drifts from them.
import { maskAccountIdentifiers } from "../../../_shared/account_masking.ts";
import { str, int, arr, fail, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";
import {
  executeUserVaultTool,
  listUserVaultGrants,
  resolveVaultWebBase,
  userVaultTools,
  VAULT_LINK_TTL,
  VAULT_MAX_USES,
  type VaultClient,
} from "../../../_shared/user_vault.ts";

/** Where the web app lives when the function has no explicit base configured. */
// The site that actually serves the capture and permission pages. The env var
// (SULY_PUBLIC_WEB_BASE_URL) still wins when it is set; this is what a link points at
// when nobody set it, and the old GitHub Pages host answers 404 for both routes.
const FALLBACK_WEB_BASE = "https://solina.suly.cloud";

const NOT_PROVISIONED =
  "خزنة الأسرار لسه مش مفعّلة على السيرفر، فما عملتش حاجة. محتاجة الميجريشن بتاعتها تتطبق الأول، وبعدها أقدر أعملك رابط.";
const VAULT_FAILED = "الخزنة مش راضية ترد دلوقتي، فما عملتش حاجة. جرّب تاني بعد شوية.";
const BAD_INPUT =
  "الطلب فيه حاجة مش مظبوطة: راجع مفتاح السر والاستخدامات المسموحة وحد الاستخدام ومدة الرابط، فما عملتش حاجة.";
const EMPTY_VAULT =
  "خزنتك فاضية دلوقتي. لو عندك مفتاح أو توكن عايز الوكيل يستخدمه، أقدر أعملك رابط تضيفه فيه من غير ما تكتبه في المحادثة.";
const NO_VALUE_NOTE = "قيم الأسرار نفسها مش موجودة عندي ومش بتتقرأ: السر بيتستخدم في مكانه، ومش بيتعرض لك ولا لي.";

/** The declared tool, so the schema a test compares against is the module's, not a copy. */
function declared(name: string) {
  const tool = userVaultTools.find((item) => item.name === name);
  if (!tool) throw new Error(`vault_skill_missing_declaration:${name}`);
  return tool;
}

function webBase(): string {
  try {
    return resolveVaultWebBase();
  } catch {
    return FALLBACK_WEB_BASE;
  }
}

/** A function that is not there yet is a different answer from a refusal, and the person
 *  should hear which one it is. */
function refusal(error: unknown): SkillResult {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/^invalid_/.test(message)) return fail(BAD_INPUT, "vault_invalid_input");
  if (/PGRST202|Could not find the function|schema cache|does not exist|vault_tool_not_available/i.test(message)) {
    return fail(NOT_PROVISIONED, "vault_not_provisioned");
  }
  return fail(VAULT_FAILED, "vault_unavailable");
}

function formatDay(iso: string | null): string {
  if (!iso) return "لسه ما اتستخدمش";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "لسه ما اتستخدمش";
  return new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo" }).format(date);
}

const SCOPE_LABEL: Record<string, string> = { once: "مرة واحدة", always: "دائمًا" };
const STATUS_LABEL: Record<string, string> = {
  active: "ساري",
  consumed: "استُهلك",
  revoked: "ملغي",
  expired: "منتهي",
};

type EntryRow = {
  slot_key: string;
  label: string;
  allowed_actions: string[];
  uses_count: number;
  max_uses: number;
  last_used_at: string | null;
};

type VaultGrantRow = {
  label: string;
  actionKey: string;
  scope: string;
  usesCount: number;
  usesLimit: number;
  status: string;
};

/**
 * The text a model reads when the person asks what is in their vault. Exported so a test can call
 * the real builder with the real shapes instead of trusting that the mask was wired in: every label
 * that leaves this tool is masked here, and the test fails if one is not.
 */
export function vaultListingLines(entries: EntryRow[], grants: VaultGrantRow[]): string[] {
  const lines: string[] = [`الخزنة فيها ${entries.length} سر:`];
  for (const entry of entries) {
    const actions = entry.allowed_actions?.length ? entry.allowed_actions.join("، ") : "لسه محدّدش";
    lines.push(
      `- «${maskAccountIdentifiers(entry.label)}»: مسموح استخدامه في ${actions}. استُخدم ${entry.uses_count} من ${entry.max_uses}. آخر استخدام: ${formatDay(entry.last_used_at)}.`,
    );
  }

  // The grants are the permission layer's own record, and the person's question about a
  // secret is usually "may it be used, and how many times is left".
  const live = grants.filter((grant) => grant.status === "active");
  if (live.length === 0) {
    lines.push("مفيش إذن استخدام ساري دلوقتي. لو محتاج تستخدم سر، اطلب إذن من المستخدم الأول.");
  } else {
    lines.push(`أذونات سارية (${live.length}):`);
    for (const grant of live) {
      lines.push(
        `- «${maskAccountIdentifiers(grant.label)}» في ${grant.actionKey}: ${SCOPE_LABEL[grant.scope] ?? grant.scope}، استُخدم ${grant.usesCount} من ${grant.usesLimit}.`,
      );
    }
  }

  const spent = grants.filter((grant) => grant.status !== "active").slice(0, 5);
  if (spent.length) {
    lines.push(
      `أذونات منتهية أو ملغية: ${spent.map((grant) => `«${maskAccountIdentifiers(grant.label)}» ${grant.actionKey} (${STATUS_LABEL[grant.status] ?? grant.status})`).join("، ")}.`,
    );
  }

  lines.push(NO_VALUE_NOTE);
  return lines;
}

export const VAULT_SKILLS: SkillSpec[] = [
  {
    id: "vault.list",
    title: "أسرار الخزنة وحالتها",
    family: "vault",
    description:
      "اعرض أسماء الأسرار المحفوظة في خزنة المستخدم، وما يُسمح باستخدام كل سر فيه، وكم مرة استُخدم من حده، والأذونات السارية. لا تُرجع أي قيمة سر.",
    runner: "llm",
    effect: declared("vault.list").effect,
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261209170000_user_secret_vault.sql",
    status: "native",
    needs: ["vault migrations applied"],
    run: async (_input, ctx) => {
      try {
        const result = await executeUserVaultTool(ctx.supabase as VaultClient, ctx.userId, "vault.list", {}, webBase());
        const entries = (Array.isArray(result.entries) ? result.entries : []) as EntryRow[];
        if (entries.length === 0) return { ok: true, text: EMPTY_VAULT };

        const grants = await listUserVaultGrants(ctx.supabase as VaultClient, ctx.userId);
        return { ok: true, text: vaultListingLines(entries, grants).join("\n") };
      } catch (error) {
        return refusal(error);
      }
    },
  },
  {
    id: "vault.request_secret",
    title: "رابط إضافة سر للخزنة",
    family: "vault",
    description:
      "أنشئ رابطًا قصير العمر صالحًا لمرة واحدة ليضيف المستخدم سرًا بنفسه في الخزنة بدل كتابته في المحادثة. الرابط يحدد ما يُسمح باستخدام السر فيه وبأي حد أقصى للاستخدام.",
    runner: "llm",
    effect: declared("vault.request_secret").effect,
    // Approve, not act: a link is a capability. The loop shows the preview and mints nothing
    // until the person confirms, and the registry refuses a write that is not approval-gated.
    requiresApproval: declared("vault.request_secret").requiresApproval,
    tier: "approve",
    props: {
      slot_key: str("اسم قصير للسر بحروف إنجليزي صغيرة وأرقام، من غير مسافات."),
      label: str("اسم يقرأه المستخدم ويوصف السر، زي «مفتاح خدمة البحث»."),
      allowed_actions: arr("الاستخدامات المسموحة لهذا السر، كل استخدام كلمة إنجليزي واحدة من غير مسافات، زي web.search. مطلوب واحد على الأقل."),
      description: str("سطر يوضح للمستخدم لماذا يُطلب السر."),
      max_uses: int(`أقصى عدد مرات استخدام للسر، من ${VAULT_MAX_USES.min} إلى ${VAULT_MAX_USES.max}. الافتراضي ${VAULT_MAX_USES.default}.`),
      ttl_minutes: int(`صلاحية الرابط بالدقائق، من ${VAULT_LINK_TTL.min} إلى ${VAULT_LINK_TTL.max}. الافتراضي ${VAULT_LINK_TTL.default}.`),
    },
    required: ["slot_key", "label", "allowed_actions"],
    source: "native: supabase/migrations/20261209170000_user_secret_vault.sql",
    status: "native",
    needs: ["vault migrations applied"],
    run: async (input, ctx) => {
      try {
        const result = await executeUserVaultTool(ctx.supabase as VaultClient, ctx.userId, "vault.request_secret", input, webBase());
        const actions = Array.isArray(input.allowed_actions) ? input.allowed_actions.map(String).join("، ") : "";
        const ttl = typeof input.ttl_minutes === "number" ? input.ttl_minutes : VAULT_LINK_TTL.default;
        const maxUses = typeof input.max_uses === "number" ? input.max_uses : VAULT_MAX_USES.default;
        const text = [
          `رابط إضافة «${maskAccountIdentifiers(String(result.label ?? ""))}» جاهز. ابعته للمستخدم زي ما هو:`,
          String(result.url ?? ""),
          `الرابط صالح لمرة واحدة، ولمدة ${ttl} دقيقة، وبيبطل بعد الحفظ أو بعد الاستخدام.`,
          `بيسمح باستخدام السر في: ${actions}، وبحد أقصى ${maxUses} استخدام.`,
          "متطلبش من المستخدم يكتب القيمة في المحادثة، ومتحاولش تقراها: القيمة بتتحفظ في الخزنة على طول.",
        ].join("\n");
        return { ok: true, text, data: { slot_key: result.slot_key, expires_at: result.expires_at } };
      } catch (error) {
        return refusal(error);
      }
    },
  },
  {
    id: "vault.request_permission",
    title: "طلب إذن استخدام سر",
    family: "vault",
    description:
      "اطلب من المستخدم إذنًا لاستخدام سر واحد في عمل واحد محدد، وهو يختار مرة واحدة أو دائمًا أو الرفض. لا تستخدم السر قبل أن يوافق.",
    runner: "llm",
    effect: declared("vault.request_permission").effect,
    tier: "act",
    props: {
      slot_key: str("مفتاح السر المحفوظ في الخزنة."),
      action_key: str("العمل المطلوب استخدام السر فيه، كلمة إنجليزي واحدة من غير مسافات، زي web.search."),
      reason: str("سبب الطلب بجملة واحدة يقرأها المستخدم."),
      ttl_minutes: int(`صلاحية رابط الطلب بالدقائق، من ${VAULT_LINK_TTL.min} إلى ${VAULT_LINK_TTL.max}. الافتراضي ${VAULT_LINK_TTL.default}.`),
    },
    required: ["slot_key", "action_key"],
    source: "native: supabase/migrations/20261209173000_user_vault_permissions.sql",
    status: "native",
    needs: ["vault migrations applied"],
    run: async (input, ctx) => {
      try {
        const result = await executeUserVaultTool(ctx.supabase as VaultClient, ctx.userId, "vault.request_permission", input, webBase());
        let label = String(result.slot_key ?? "");
        try {
          const listed = await executeUserVaultTool(ctx.supabase as VaultClient, ctx.userId, "vault.list", {}, webBase());
          const entries = (Array.isArray(listed.entries) ? listed.entries : []) as EntryRow[];
          label = entries.find((entry) => entry.slot_key === result.slot_key)?.label ?? label;
        } catch {
          // A readable label is a nicety; the request itself is what matters.
        }
        const text = [
          `طلب إذن جاهز: «${maskAccountIdentifiers(label)}» عشان ${String(result.action_key ?? "")}. ابعته للمستخدم زي ما هو:`,
          String(result.url ?? ""),
          "هو اللي يختار من الصفحة: مرة واحدة، أو دائمًا، أو رفض. متستخدمش السر قبل ما يوافق.",
        ].join("\n");
        return { ok: true, text, data: { slot_key: result.slot_key, action_key: result.action_key, expires_at: result.expires_at } };
      } catch (error) {
        return refusal(error);
      }
    },
  },
];
