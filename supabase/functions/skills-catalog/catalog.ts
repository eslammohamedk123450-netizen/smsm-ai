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
  { key: "github", labelAr: "GitHub", labelEn: "GitHub" },
  { key: "gmail", labelAr: "جيميل", labelEn: "Gmail" },
  { key: "calendar", labelAr: "التقويم", labelEn: "Calendar" },
  { key: "drive", labelAr: "الملفات", labelEn: "Drive" },
  { key: "site", labelAr: "المواقع", labelEn: "Sites" },
  { key: "vault", labelAr: "خزنة الأسرار", labelEn: "Vault" },
];

export interface CatalogProbe {
  /** Names of the secrets this project has configured. Values are never read or returned. */
  secretNames: string[];
  /** True/false when the model pool was read; null when the check itself failed. */
  hasVisionModel: boolean | null;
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
  /** The requirement text exactly as the registry records it. */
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

/** Returns the Arabic reason a requirement is not met, or null when it is. */
function unmetRequirement(need: string, probe: CatalogProbe): string | null {
  if (/vision/i.test(need) && /model/i.test(need)) {
    if (probe.hasVisionModel === true) return null;
    if (probe.hasVisionModel === null) return "تعذر التحقق من موديل يقرأ الصور الآن.";
    return "لا يوجد موديل يقرأ الصور في المنصة الآن.";
  }
  // A skill that runs on the person's own connected account has no key to configure: what it needs
  // is the connection itself, and the reason says where to make it.
  if (/connected .*account/i.test(need)) {
    return "محتاجة حساب مربوط من شاشة التطبيقات المتصلة قبل ما تشتغل.";
  }
  const tokens = secretTokens(need);
  if (tokens.length === 0) return ADAPTATION_REASON;
  const missing = tokens.filter((token) => !secretConfigured(probe.secretNames, token));
  if (missing.length === 0) return null;
  const names = missing.map((token) =>
    token.includes("*") ? `مفاتيح ${token.slice(0, token.indexOf("*")).replace(/_$/, "")}` : token
  );
  return `تحتاج ${names.join(" و ")} في أسرار المشروع، ولم يُضبط بعد.`;
}

function describe(skill: SkillSpec, probe: CatalogProbe, state: CatalogState, gateReasonAr: string | null): CatalogSkill {
  const needs = skill.needs ?? [];
  let reasonAr: string | null = gateReasonAr;
  if (reasonAr === null) {
    if (state === "catalog_only") reasonAr = ADAPTATION_REASON;
    else if (skill.status === "ported_needs_key") {
      reasonAr = needs.map((need) => unmetRequirement(need, probe)).find((reason) => reason !== null) ?? null;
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
    needs,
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
