// What each service will actually allow, and where the number came from.
//
// The distributor needs a ceiling per key per window. Most providers publish one; several publish it
// per plan, per model, or only in a dashboard, and a few publish nothing at all. A number that is
// wrong is worse than no number: the distributor would look like it is spreading load while the
// provider throttles the person anyway. So every field here is either a number this repository
// verified against the provider's own documentation on `verifiedAt`, or `null` with a note saying
// where the real number lives.
//
// `cost` is the other half of the choice, and it is the one that matters for a tiny budget: free
// capacity is spent before capacity that is already paid for, and both before anything metered.
// Nothing here can turn a paid tier on; it only decides which existing key to use first.
import type { ServiceSlot } from "./service_keys.ts";

export type CostTier = "free" | "already_paid" | "metered";

export type ServiceLimit = {
  service: string;
  /** Requests per minute, when the provider publishes one. */
  rpm: number | null;
  /** Requests per hour. Providers rarely publish it; null is not zero. */
  rph: number | null;
  /** Requests per day. */
  rpd: number | null;
  /** Parallel jobs, for a provider that limits concurrency instead of rate. */
  concurrency: number | null;
  cost: CostTier;
  /** What the number counts, when it is not a plain request. */
  unitNote: string | null;
  /** Where the number comes from, or where the real one lives when it is unknown. */
  source: string;
  /** The date this repository last checked the source. Null when nothing was verified. */
  verifiedAt: string | null;
};

const CHECKED = "2026-12-14";

/**
 * The limits of the services a wired capability can spend, and nothing else. A service with no row
 * is treated as fully unknown rather than as unlimited: `limitsFor` says so in words.
 */
export const SERVICE_LIMITS: Record<string, ServiceLimit> = {
  groq: {
    service: "groq",
    rpm: 20,
    rph: null,
    rpd: 2000,
    concurrency: null,
    cost: "free",
    unitNote: "whisper-large-v3 on the free tier: 20 RPM, 2,000 RPD, and 7,200 audio seconds per hour",
    source: "https://console.groq.com/docs/rate-limits",
    verifiedAt: CHECKED,
  },
  tavily: {
    service: "tavily",
    rpm: 100,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "free",
    unitNote: "the free Researcher plan: 100 RPM; the monthly credit allowance is on the pricing page, not the API docs",
    source: "https://docs.tavily.com/documentation/rate-limits",
    verifiedAt: CHECKED,
  },
  exa: {
    service: "exa",
    rpm: 600,
    rph: null,
    rpd: null,
    concurrency: 50,
    cost: "free",
    unitNote: "the free Starter plan publishes 10 requests per second, recorded here as 600 per minute (10 × 60)",
    source: "https://docs.exa.ai/reference/rate-limits",
    verifiedAt: CHECKED,
  },
  assemblyai: {
    service: "assemblyai",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: 5,
    cost: "free",
    unitNote: "the free account runs 5 transcriptions at once; no request rate is published",
    source: "https://www.assemblyai.com/docs/rate-limits",
    verifiedAt: CHECKED,
  },
  deepgram: {
    service: "deepgram",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "already_paid",
    unitNote: "concurrency is set by the plan and shown in the console; the documentation page this repository knew is gone",
    source: "https://developers.deepgram.com/docs/rate-limits",
    verifiedAt: null,
  },
  firecrawl: {
    service: "firecrawl",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "already_paid",
    unitNote: "requests per minute and concurrent browsers are set by the plan; the free plan's numbers are on the pricing page",
    source: "https://docs.firecrawl.dev/rate-limits",
    verifiedAt: null,
  },
  speechify: {
    service: "speechify",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "already_paid",
    unitNote: "the plan limits characters per month, not requests; the allowance is in the dashboard",
    source: "https://docs.sws.speechify.com/",
    verifiedAt: null,
  },
  gemini: {
    service: "gemini",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "free",
    unitNote: "limits are per model and per project, and the table on the documentation page is not machine-readable; read them in AI Studio",
    source: "https://ai.google.dev/gemini-api/docs/rate-limits",
    verifiedAt: null,
  },
  openrouter: {
    service: "openrouter",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "free",
    unitNote: "free-model request caps are per model and per account, and the documentation lists no numbers",
    source: "https://openrouter.ai/docs/api-reference/limits",
    verifiedAt: null,
  },
  agnes: {
    service: "agnes",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "already_paid",
    unitNote: "no published limit was found",
    source: "",
    verifiedAt: null,
  },
};

/** The limit for a service, or a record that says plainly that nothing is known about it. */
export function limitsFor(service: string | null | undefined): ServiceLimit {
  const name = (service ?? "").trim().toLowerCase();
  const known = SERVICE_LIMITS[name];
  if (known) return known;
  return {
    service: name || "unknown",
    rpm: null,
    rph: null,
    rpd: null,
    concurrency: null,
    cost: "already_paid",
    unitNote: "no limit is published for this service, so none is assumed",
    source: "",
    verifiedAt: null,
  };
}

/** The cost tier of a family when one of its services has no row: the safest tier, never "free". */
export function costTierOf(service: string | null | undefined): CostTier {
  return limitsFor(service).cost;
}

/** Whether anything at all is known about a service's ceiling. */
export function hasKnownLimit(service: string | null | undefined): boolean {
  const limit = limitsFor(service);
  return limit.rpm !== null || limit.rph !== null || limit.rpd !== null || limit.concurrency !== null;
}

/** The family a slot belongs to, for the sentences the person reads. */
export type Capability = "speechIn" | "search" | "crawl" | "speechOut" | "image" | "models" | "mail";

export const CAPABILITY_LABEL: Record<Capability, string> = {
  speechIn: "تفريغ الرسايل الصوتية",
  search: "البحث في الويب",
  crawl: "قراءة الصفحات",
  speechOut: "الكلام بصوت",
  image: "توليد الصور",
  models: "الشات",
  mail: "الإيميل",
};

/** The slot a capability spends, when a caller has the capability and not the slot. */
export function capabilitySlotKey(capability: Capability): string {
  return capability === "speechIn"
    ? "speechIn"
    : capability === "speechOut"
      ? "speechOut"
      : capability;
}

export type { ServiceSlot };
