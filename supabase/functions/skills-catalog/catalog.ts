// The skills catalog the app shows.
//
// The list is never written here. Every row comes from ../ai-router/skills/registry.ts, so a skill
// added to the router shows up in the app without a second edit. Two things decide whether a row is
// available: the gate (a skill whose test has not passed is blocked and says so), and what this
// project actually has configured (a secret that is missing, a model the platform does not have).
// A skill that cannot run is returned as unavailable with the plain Arabic reason, so the screen
// greys it out instead of offering something that would fail.
import { BLOCKED, CATALOG_ONLY, SKILLS } from "../ai-router/skills/registry.ts";
import type { RefusalReason } from "../ai-router/skills/gate.ts";
import type { SkillSpec } from "../ai-router/skills/types.ts";
import { billingModeFor, decideSkillGate } from "../_shared/skill_cost_gate.ts";
import { SERVICE_SLOTS, serviceFromLabel, slotMatchesAlias } from "../_shared/service_keys.ts";

/** Arabic and English names for the families, in the order the registry merges them. */
export const FAMILY_LABELS: Array<{ key: string; labelAr: string; labelEn: string }> = [
  { key: "writing", labelAr: "الكتابة", labelEn: "Writing" },
  { key: "content", labelAr: "المحتوى", labelEn: "Content" },
  { key: "documents", labelAr: "المستندات", labelEn: "Documents" },
  { key: "reading", labelAr: "القراءة", labelEn: "Reading" },
  { key: "cv", labelAr: "السيرة الذاتية", labelEn: "CV" },
  { key: "study", labelAr: "المذاكرة", labelEn: "Study" },
  { key: "research", labelAr: "البحث", labelEn: "Research" },
  { key: "voice", labelAr: "الصوت", labelEn: "Voice" },
  { key: "design", labelAr: "التصميم", labelEn: "Design" },
  { key: "montage", labelAr: "المونتاج", labelEn: "Montage" },
  { key: "media", labelAr: "الصور والصوت", labelEn: "Media" },
  { key: "github", labelAr: "GitHub", labelEn: "GitHub" },
  { key: "cloudflare", labelAr: "Cloudflare", labelEn: "Cloudflare" },
  { key: "supabase", labelAr: "Supabase", labelEn: "Supabase" },
  { key: "gmail", labelAr: "جيميل", labelEn: "Gmail" },
  { key: "calendar", labelAr: "التقويم", labelEn: "Calendar" },
  { key: "drive", labelAr: "الملفات", labelEn: "Drive" },
  { key: "site", labelAr: "المواقع", labelEn: "Sites" },
  { key: "vault", labelAr: "خزنة الأسرار", labelEn: "Vault" },
  { key: "tasks", labelAr: "المهام", labelEn: "Tasks" },
  { key: "goals", labelAr: "الأهداف", labelEn: "Goals" },
  { key: "courses", labelAr: "الكورسات", labelEn: "Courses" },
  { key: "learning", labelAr: "التعلّم", labelEn: "Learning" },
  { key: "teach", labelAr: "التعليم", labelEn: "Teaching" },
  { key: "deck", labelAr: "العروض", labelEn: "Decks" },
  { key: "product", labelAr: "المنتج", labelEn: "Product" },
  { key: "ops", labelAr: "التشغيل", labelEn: "Ops" },
  { key: "craft", labelAr: "التطوير", labelEn: "Craft" },
  { key: "mobile", labelAr: "تطبيقات الموبايل", labelEn: "Mobile" },
  { key: "mail", labelAr: "مراقبة البريد", labelEn: "Mail watch" },
  { key: "device", labelAr: "الكمبيوتر", labelEn: "Your computer" },
  { key: "company", labelAr: "الشركة", labelEn: "Company" },
  { key: "invites", labelAr: "الدعوات", labelEn: "Invites" },
  { key: "contributions", labelAr: "المساهمات", labelEn: "Contributions" },
];

/** What a connected-account check found for one toolkit. */
export type ConnectionState = "connected" | "none" | "unknown";

export interface CatalogProbe {
  /** "free" until the paid version exists. A metered skill is locked while the product is free. */
  productMode?: "free" | "paid";
  /** Names of the secrets this project has configured. Values are never read or returned. */
  secretNames: string[];
  /** True/false when the model pool was read; null when the check itself failed. */
  hasVisionModel: boolean | null;
  /**
   * Per-toolkit connection state, keyed by Composio toolkit slug. A toolkit that is absent was never
   * checked, and "unknown" means the check ran and failed. No account id, address or name is kept
   * here: a catalog row only needs the yes, the no, or the admission that it could not tell.
   */
  connections?: Record<string, ConnectionState>;
  /**
   * The vault entries the caller holds, as slot and allowed actions only (never a value). A skill
   * whose runner resolves its key through the vault (research, page reading) is runnable on a key
   * held there, so a missing environment name alone must not mark it unavailable.
   */
  vaultEntries?: Array<{ slotKey: string; allowedActions: string[]; label?: string }>;
}

export type CatalogState = "live" | "blocked" | "catalog_only";

export interface CatalogSkill {
  id: string;
  title: string;
  description: string;
  family: string;
  runner: string;
  status: string;
  /** live: registered and callable. blocked: its test has not passed. catalog_only: not runnable here. */
  state: CatalogState;
  available: boolean;
  /** Plain Arabic reason when `available` is false, otherwise null. */
  reasonAr: string | null;
  /** flat: covered by a plan or capped at no cost. metered: spends a one-time provider credit. */
  billingMode: "flat" | "metered";
  /**
   * True when a connected account decides this row, whatever that account's state is today. Set by
   * the same call that writes `reasonAr`, so a screen, a test and the gate cannot disagree about it.
   */
  connectionGated: boolean;
  /** The requirements in the person's words. Empty when the reason line already says it. */
  needs: string[];
}

export interface CatalogFamily {
  key: string;
  labelAr: string;
  labelEn: string;
  total: number;
  available: number;
  skills: CatalogSkill[];
}

export interface CatalogView {
  families: CatalogFamily[];
  counts: { total: number; available: number; blocked: number };
  generatedAt: string;
}

/** Secrets named inside a requirement, e.g. "TAVILY_API_KEY in the function secrets" or "VERYFI_*". */
const SECRET_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9*]+)+(?![A-Z0-9_])/g;

function secretTokens(need: string): string[] {
  return [...new Set(need.match(SECRET_TOKEN) ?? [])];
}

/**
 * Environment names whose runner also resolves through the vault (resolveServiceKey), mapped to the
 * slot and action pairs it tries. Derived from the same table the runner uses, so the two cannot
 * drift. A name the runner reads only from the environment (VERYFI_*) is not here on purpose.
 */
function vaultAttemptsFor(token: string): ReadonlyArray<{ slotKey: string; actionKey: string }> {
  for (const slot of Object.values(SERVICE_SLOTS)) {
    if ((slot.env as readonly string[]).includes(token)) return slot.attempts ?? [{ slotKey: slot.slotKey, actionKey: slot.actionKey }];
  }
  return [];
}

/**
 * Whether the vault can serve this requirement, by the same rule the runner uses.
 *
 * Adoption names a second key of one service `tavily-2`, and an entry may declare `read` while the
 * family's own action is `search.web`. Matching only the exact slot name and the exact action is how
 * a person with four adopted search keys was shown a research row that said it needed a key: the
 * runner found one, the screen did not. So the match is by service (the slot name, with a suffix, or
 * the entry's label) and by any action the family can spend.
 */
function vaultHolds(probe: CatalogProbe, token: string): boolean {
  const attempts = vaultAttemptsFor(token);
  if (attempts.length === 0) return false;
  const aliases = attempts.map((attempt) => attempt.slotKey);
  const actions = new Set<string>(["read", ...attempts.map((attempt) => attempt.actionKey)]);
  return (probe.vaultEntries ?? []).some((entry) => {
    const named = aliases.some((alias) => slotMatchesAlias(entry.slotKey, alias)) ||
      aliases.includes(serviceFromLabel(entry.label ?? ""));
    if (!named) return false;
    return entry.allowedActions.some((action) => actions.has(action));
  });
}

function secretConfigured(secretNames: string[], token: string): boolean {
  if (token.includes("*")) {
    // A wildcard names a credential set, not one key. The runner reads the whole set (a client id
    // and an api key), so one matching name is not enough to call the skill runnable.
    const prefix = token.slice(0, token.indexOf("*"));
    return secretNames.filter((name) => name.startsWith(prefix)).length >= 2;
  }
  return secretNames.includes(token);
}

const ADAPTATION_REASON = "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.";

/** What the gate says, in the words the screen shows. */
const GATE_REASONS: Record<RefusalReason, string> = {
  no_test: "لم تُختبر بعد، فلم تُسجَّل. تحتاج اختباراً ينجح قبل أن تُتاح.",
  test_failed: "اختبارها فشل، فهي موقوفة حتى تُصلَح. لن يعرضها المساعد عليك قبل ذلك.",
  infra_failed: "فحص المهارات نفسه فشل في هذه النسخة، فوقفت كل المهارات.",
};

const CONNECTED_ACCOUNT_NEED = /connected .*account/i;

const CONNECT_ACCOUNT_REASON = "محتاجة حساب مربوط من شاشة التطبيقات المتصلة قبل ما تشتغل.";
const UNVERIFIED_CONNECTION_REASON = "تعذر التحقق من الحساب المربوط الآن، فمش متأكد إنها شغالة. جرّب تحديث الصفحة.";

/** The toolkits a need can name, in the order a need is matched. */
const TOOLKIT_BY_ACCOUNT: Array<{ toolkit: string; pattern: RegExp }> = [
  { toolkit: "github", pattern: /github/i },
  { toolkit: "googlecalendar", pattern: /calendar/i },
  { toolkit: "googledrive", pattern: /drive/i },
  { toolkit: "gmail", pattern: /gmail/i },
  // Supabase is connected with our own OAuth app, not the vendor, but the row still turns on only
  // when that grant exists - so it is a toolkit here like the others, answered by our own store.
  { toolkit: "supabase", pattern: /supabase/i },
];

/** The Composio toolkit a "connected ... account" need names, or null when it names none. */
export function toolkitForNeed(need: string): string | null {
  if (!CONNECTED_ACCOUNT_NEED.test(need)) return null;
  return TOOLKIT_BY_ACCOUNT.find((entry) => entry.pattern.test(need))?.toolkit ?? null;
}

/**
 * The toolkits whose connection state decides a row, read from the registry rather than listed here:
 * only a row that consults its needs can be turned on by an answer, so only those toolkits are worth
 * one network call each. One call per toolkit, never one per skill.
 */
export function requiredConnectionToolkits(): string[] {
  const toolkits = new Set<string>();
  for (const skill of [...SKILLS, ...BLOCKED.map((entry) => entry.skill), ...CATALOG_ONLY]) {
    if (skill.status !== "ported_needs_key") continue;
    for (const need of skill.needs ?? []) {
      const toolkit = toolkitForNeed(need);
      if (toolkit) toolkits.add(toolkit);
    }
  }
  return [...toolkits].sort();
}

/**
 * What a missing credential is for, in the person's words. Keyed by the credential's own prefix, so
 * a single name (TAVILY_API_KEY) and a wildcard set (VERYFI_*) both land on a sentence about what
 * the skill needs. The variable name itself is plumbing and never reaches him.
 */
const SECRET_WORDS: Array<{ prefix: string; words: string }> = [
  { prefix: "TAVILY", words: "مفتاح بحث على الويب" },
  { prefix: "FIRECRAWL", words: "مفتاح قراءة صفحات الويب" },
  { prefix: "VERYFI", words: "مفاتيح خدمة تقرأ الفواتير والإيصالات" },
  { prefix: "DAYTONA", words: "مفتاح خدمة تشغيل المونتاج" },
  { prefix: "OPENAI", words: "مفتاح موديل ذكاء اصطناعي" },
  { prefix: "ANTHROPIC", words: "مفتاح موديل ذكاء اصطناعي" },
  { prefix: "GOOGLE", words: "مفتاح خدمة من جوجل" },
  { prefix: "STRIPE", words: "مفتاح مدفوعات" },
];

/** The words for one missing credential; an unlisted one is still a key, never its variable name. */
function secretWords(token: string): string {
  const name = token.toUpperCase();
  return SECRET_WORDS.find((entry) => name.startsWith(entry.prefix))?.words ?? "مفتاح خدمة خارجية";
}

/**
 * What one requirement decides: whether it is met, the words to show when it is not, whether the row
 * depends on a connected account at all, and how the requirement itself reads to the person.
 *
 * All four come out of one call on purpose. The flag a test counts, the sentence the screen shows and
 * the words on the row are then the same answer, and cannot drift into three opinions.
 */
interface RequirementCheck {
  /** True when a connected account decides this row, whatever that account's state is today. */
  connectionGated: boolean;
  /** The Arabic reason it is not met, or null when it is. */
  reasonAr: string | null;
  /** The requirement in his words; empty when the reason line already says it. */
  words: string;
}

function checkRequirement(need: string, probe: CatalogProbe): RequirementCheck {
  const tokens = secretTokens(need);
  const keyWords = tokens.length > 0 ? [...new Set(tokens.map(secretWords))].join(" و ") : "";
  if (/vision/i.test(need) && /model/i.test(need)) {
    const reasonAr = probe.hasVisionModel === true
      ? null
      : probe.hasVisionModel === null
      ? "تعذر التحقق من موديل يقرأ الصور الآن."
      : "لا يوجد موديل يقرأ الصور في المنصة الآن.";
    return { connectionGated: false, reasonAr, words: keyWords || ADAPTATION_REASON };
  }
  // A skill that runs on the person's own connected account has no key to configure: what it needs
  // is the connection itself. The probe answers per toolkit, so a connected account turns the family
  // on, a missing one says where to make it, and a failed check says it could not tell instead of
  // claiming either.
  if (CONNECTED_ACCOUNT_NEED.test(need)) {
    const toolkit = toolkitForNeed(need);
    const state = toolkit ? probe.connections?.[toolkit] : undefined;
    const reasonAr = state === "connected"
      ? null
      : state === "unknown"
      ? UNVERIFIED_CONNECTION_REASON
      : CONNECT_ACCOUNT_REASON;
    // The reason line already carries this sentence, so the row's own words stay empty.
    return { connectionGated: true, reasonAr, words: "" };
  }
  if (tokens.length === 0) return { connectionGated: false, reasonAr: ADAPTATION_REASON, words: ADAPTATION_REASON };
  const missing = tokens.filter((token) => !secretConfigured(probe.secretNames, token) && !vaultHolds(probe, token));
  const reasonAr = missing.length === 0
    ? null
    : `محتاجة ${[...new Set(missing.map(secretWords))].join(" و ")}، ولسه ما اتظبطش في إعدادات المشروع.`;
  return { connectionGated: false, reasonAr, words: keyWords };
}

function describe(skill: SkillSpec, probe: CatalogProbe, state: CatalogState, gateReasonAr: string | null): CatalogSkill {
  const needs = skill.needs ?? [];
  // One call per requirement, used three ways below: the gate flag, the reason, and the row's words.
  const checks = needs.map((need) => checkRequirement(need, probe));
  // Only a row whose reason is decided by its needs can have its answer decided by a connection: a
  // catalog-only row is off for another reason, and a skill that does not consult its needs at all
  // stays offered whatever the account state is.
  const connectionGated = state !== "catalog_only" && skill.status === "ported_needs_key" &&
    checks.some((check) => check.connectionGated);
  let reasonAr: string | null = gateReasonAr;
  const billingMode = billingModeFor(skill.id);
  // A metered skill in the free launch is shown, not dropped: it is locked with the sentence that
  // says what the paid version adds.
  if (reasonAr === null && billingMode === "metered" && probe.productMode !== "paid") {
    reasonAr = decideSkillGate(probe.productMode ?? "free", skill.id).reasonAr;
  }
  if (reasonAr === null) {
    if (state === "catalog_only") reasonAr = ADAPTATION_REASON;
    else if (skill.status === "ported_needs_key") {
      reasonAr = checks.find((check) => check.reasonAr !== null)?.reasonAr ?? null;
    }
  }
  return {
    id: skill.id,
    title: skill.title,
    description: skill.description,
    family: skill.family,
    runner: skill.runner,
    status: skill.status,
    state,
    available: reasonAr === null,
    reasonAr,
    billingMode,
    connectionGated,
    needs: checks.map((check) => check.words).filter((words) => words.length > 0),
  };
}

export function buildCatalogView(probe: CatalogProbe, now: Date = new Date()): CatalogView {
  const rows: CatalogSkill[] = [
    ...SKILLS.map((skill) => describe(skill, probe, "live", null)),
    ...BLOCKED.map((entry) => describe(entry.skill, probe, "blocked", GATE_REASONS[entry.reason])),
    ...CATALOG_ONLY.map((skill) => describe(skill, probe, "catalog_only", null)),
  ];
  const families: CatalogFamily[] = FAMILY_LABELS.map((label) => {
    const skills = rows.filter((row) => row.family === label.key);
    return {
      key: label.key,
      labelAr: label.labelAr,
      labelEn: label.labelEn,
      total: skills.length,
      available: skills.filter((skill) => skill.available).length,
      skills,
    };
  });
  // A family the registry grows but this list does not name yet still reaches the app.
  const known = new Set(FAMILY_LABELS.map((label) => label.key));
  for (const key of [...new Set(rows.map((row) => row.family))].sort()) {
    if (known.has(key)) continue;
    const skills = rows.filter((row) => row.family === key);
    families.push({
      key,
      labelAr: key,
      labelEn: key,
      total: skills.length,
      available: skills.filter((skill) => skill.available).length,
      skills,
    });
  }
  return {
    families: families.filter((family) => family.total > 0),
    counts: {
      total: rows.length,
      available: rows.filter((row) => row.available).length,
      blocked: rows.filter((row) => row.state === "blocked").length,
    },
    generatedAt: now.toISOString(),
  };
}
