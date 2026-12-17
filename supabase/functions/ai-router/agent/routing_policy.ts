import { carriesStage } from "./model_output_caps.ts";
import { outputFloorFor } from "./reasoning_budget.ts";

export type AgentRole = "chat" | "planner" | "worker" | "reviewer" | "summarizer";

export type MeasuredState =
  /** Answered 200 and, where tested, returned a real tool call. */
  | "usable"
  /**
   * 429 with the provider's own daily allowance for this model set to zero on the
   * free tier. Not a temporary condition: waiting changes nothing, only billing does.
   */
  | "quota_blocked"
  /** 503 high demand at test time. Temporary by definition. */
  | "capacity"
  /** 404: the provider does not serve it to this key at all. */
  | "absent"
  /** 400: the key serves the model, but not through the chat-completions path. */
  | "wrong_endpoint"
  /** The key serves it, but this project has no model row, so the router cannot pick it. */
  | "no_row";

/** The four jobs a person actually asks for. Evidence, never a vendor claim. */
export type JobKey = "talk" | "write" | "see" | "code";

export const JOB_LABELS: Record<JobKey, string> = {
  talk: "الكلام والرد",
  write: "الكتابة بالنص المطلوب",
  see: "قراءة صورة",
  code: "كتابة كود بيشتغل",
};

export interface ModelMeasurement {
  identifier: string;
  state: MeasuredState;
  http: number;
  /** True only where a function schema produced a real tool_calls reply and the
   *  model then answered from the tool result. */
  toolCalls: boolean;
  /** Jobs this model completed for real: an answer, a passing script, a read image. */
  jobs?: readonly JobKey[];
  /**
   * Connectors this model carried through a full round trip on the project's key:
   * a search call, a fetch call using an id from the search result, and a final
   * answer that quoted a fact only the fetched payload contained. A connector not
   * listed here has not been proven and must not be declared on the row.
   */
  connectorRoundTrip?: readonly ConnectorKey[];
  /** The provider's own per-day allowance for this model, taken from its 429 payload. */
  dailyLimit?: number;
  /**
   * When the provider said the allowance returns. A model is still usable; this is
   * the clock, not the verdict, so a spent allowance never demotes a row for good.
   */
  exhaustedUntil?: string;
  note: string;
}

export type ConnectorKey = "gmail" | "google_drive" | "github";

export const CONNECTOR_KEYS: readonly ConnectorKey[] = ["gmail", "google_drive", "github"];

/** 2026-12-09: first pass on this key. 2026-12-10 01:47-01:53 EET: every model the
 *  key lists, one real call each, plus a job battery on the working ones. */
export const MEASURED_ON = "2026-12-10";

/**
 * Every model the key lists, in strength order as measured, not as advertised.
 * "usable" means the provider answered this model through the router's own path;
 * a spent daily allowance keeps a row usable and carries the clock in
 * exhaustedUntil instead.
 */
export const MEASURED_MODELS: readonly ModelMeasurement[] = [
  { identifier: "gemini-4-hydrogen", state: "usable", http: 200, toolCalls: true, jobs: ["talk", "write", "see", "code"], note: "answered all four jobs and a two-step tool round trip; the strongest model this key serves today, and it has no row yet" },
  { identifier: "gemini-3.5-flash", state: "usable", http: 200, toolCalls: false, jobs: ["talk"], note: "answered; vision and the rest were not measured before its daily allowance ran out" },
  { identifier: "gemini-3.6-flash", state: "usable", http: 429, toolCalls: true, jobs: ["talk", "code"], connectorRoundTrip: ["gmail"], dailyLimit: 20, exhaustedUntil: "2026-12-10T10:00:00+02:00", note: "model row 6; tool calls and the Gmail round trip answered on 2026-12-09; the 20/day allowance was spent at 01:47" },
  { identifier: "gemini-3.7-flash", state: "usable", http: 429, toolCalls: false, jobs: ["talk"], dailyLimit: 20, exhaustedUntil: "2026-12-10T10:00:00+02:00", note: "listed and served; its 20/day allowance was already spent when the inventory ran" },
  { identifier: "gemini-3.8-flash", state: "usable", http: 429, toolCalls: false, jobs: ["talk"], dailyLimit: 20, exhaustedUntil: "2026-12-10T10:00:00+02:00", note: "model row 4, switched off on purpose; the key serves it but its 20/day allowance is spent" },
  { identifier: "gemini-flash-latest", state: "usable", http: 429, toolCalls: false, jobs: ["talk"], dailyLimit: 20, exhaustedUntil: "2026-12-10T10:00:00+02:00", note: "alias the key maps onto a 3.6-class model; same 20/day allowance, spent" },
  { identifier: "gemini-3-flash-preview", state: "usable", http: 200, toolCalls: true, jobs: ["talk", "write", "see", "code"], note: "answered all four jobs and the tool round trip" },
  { identifier: "gemini-3.1-flash-lite", state: "usable", http: 200, toolCalls: true, jobs: ["talk", "write", "see", "code"], note: "answered all four jobs and the tool round trip" },
  { identifier: "gemini-3.5-flash-lite", state: "usable", http: 200, toolCalls: true, jobs: ["talk", "see", "code"], connectorRoundTrip: ["gmail", "google_drive", "github"], note: "model row 3; tool calls, vision and a passing script; the writing call hit a per-minute 429, so writing is not claimed" },
  { identifier: "gemini-3.1-flash-lite-preview", state: "usable", http: 200, toolCalls: false, jobs: ["talk"], note: "answered; only a one-line reply was measured" },
  { identifier: "gemini-flash-lite-latest", state: "usable", http: 200, toolCalls: false, jobs: ["talk"], note: "answered; only a one-line reply was measured" },
  { identifier: "antigravity-preview-05-2026", state: "wrong_endpoint", http: 400, toolCalls: false, note: "exists for this key, but only on the provider Interactions API, not chat completions" },
  { identifier: "antigravity-preview-09-2026", state: "wrong_endpoint", http: 400, toolCalls: false, note: "exists for this key, but only on the provider Interactions API, not chat completions" },
  { identifier: "antigravity-preview-latest", state: "wrong_endpoint", http: 400, toolCalls: false, note: "exists for this key, but only on the provider Interactions API, not chat completions" },
  { identifier: "deep-research-max-preview-04-2026", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "deep-research-preview-04-2026", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-2.5-computer-use-preview-10-2025", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-2.5-flash", state: "absent", http: 404, toolCalls: false, note: "" },
  { identifier: "gemini-2.5-flash-image", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-2.5-flash-lite", state: "absent", http: 404, toolCalls: false, note: "" },
  { identifier: "gemini-2.5-flash-preview-tts", state: "wrong_endpoint", http: 400, toolCalls: false, note: "audio model; the chat path refuses the response modality" },
  { identifier: "gemini-2.5-pro", state: "absent", http: 404, toolCalls: false, note: "" },
  { identifier: "gemini-2.5-pro-preview-tts", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3-pro-image", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3-pro-image-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.1-flash-image", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.1-flash-image-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.1-flash-lite-image", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.1-flash-tts-preview", state: "wrong_endpoint", http: 400, toolCalls: false, note: "audio model; invalid argument on a text request" },
  { identifier: "gemini-3.1-pro-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.1-pro-preview-customtools", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-3.5-transcribe", state: "wrong_endpoint", http: 200, toolCalls: false, note: "audio in, no text out on this path" },
  { identifier: "gemini-3.8-flash-lite-tts", state: "wrong_endpoint", http: 400, toolCalls: false, note: "audio model; unhandled audio/wav response" },
  { identifier: "gemini-3.8-flash-tts", state: "wrong_endpoint", http: 200, toolCalls: false, note: "answers 200 with audio, which the chat-completions path cannot read" },
  { identifier: "gemini-4-argon", state: "absent", http: 404, toolCalls: false, note: "" },
  { identifier: "gemini-4-carbon", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-4-neon", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-nano-banana-2.1", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-nano-banana-3", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-omni-1.1-flash", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-omni-1.2-flash", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-omni-flash-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-pro-latest", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "gemini-robotics-er-2-preview", state: "usable", http: 200, toolCalls: false, jobs: ["talk"], note: "answers text; a robotics model, not a general chat model" },
  { identifier: "gemma-4-26b-a4b-it", state: "usable", http: 200, toolCalls: false, note: "answers, but leaks its <thought> tags into the reply and took 32s; not fit to face a person" },
  { identifier: "gemma-4-31b-it", state: "usable", http: 200, toolCalls: false, note: "answers, leaks <thought> tags, 104s on a two-question prompt; not fit to face a person" },
  // 2026-12-10: the models that actually served today's chat turns. They sit below the Gemini
  // rows on purpose, because strongestFor() reads this array as the strength order and a model
  // that served a turn is not thereby stronger than one that answered every job.
  //
  // toolCalls stays false for both, and that is not a downgrade: the field means a function
  // schema produced a native tool_calls reply, and the planner never gets function schemas. It
  // gets a JSON decision contract, which is what was measured here. The evidence row under
  // function_calling in ai_model_capability_evidence carries the same numbers.
  { identifier: "agnes-3.0-flash", state: "usable", http: 200, toolCalls: false, jobs: ["talk", "write"], note: "2026-12-10 11:11Z on the production planner prompt: 4 of 4 asks returned a valid bounded decision naming a real tool (research.deep_search, reading.link_summary, document.pdf, and vault.list for the vault ask) at 1,039, 655, 3,050 and 605 ms" },
  { identifier: "qwen/qwen3.8-27b", state: "usable", http: 200, toolCalls: false, jobs: ["talk", "write", "code"], note: "2026-12-10: 5 of 7 planner asks returned a valid decision naming a real tool across two passes (315, 322, 739 ms at 09:0xZ; document.pdf 1,028 ms and vault.list 767 ms at 11:11Z). The two misses were provider refusals on output tokens per minute, not wrong answers" },
  { identifier: "lyria-3-clip-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "lyria-3-pro-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "lyria-3.5", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
  { identifier: "nano-banana-pro-preview", state: "quota_blocked", http: 429, toolCalls: false, dailyLimit: 0, note: "" },
];

export function measurementFor(identifier: string | null | undefined): ModelMeasurement | null {
  if (!identifier) return null;
  return MEASURED_MODELS.find((model) => model.identifier === identifier) ?? null;
}

/** A model counts as usable only when a measurement says it answered. */
export function isMeasuredUsable(identifier: string | null | undefined): boolean {
  return measurementFor(identifier)?.state === "usable";
}

/**
 * Whether the model can serve a request at this moment: it answered when measured,
 * and any daily allowance it had spent has since returned.
 */
export function isAvailableNow(identifier: string | null | undefined, now: Date = new Date()): boolean {
  const measurement = measurementFor(identifier);
  if (!measurement || measurement.state !== "usable") return false;
  if (!measurement.exhaustedUntil) return true;
  return Date.parse(measurement.exhaustedUntil) <= now.getTime();
}

/**
 * The strongest model that actually completed this job and is free to answer now.
 * Order in MEASURED_MODELS is the strength order, so the first hit is the answer.
 * Null means no model on this key has done the job yet: say so, never guess.
 */
export function strongestFor(job: JobKey, now: Date = new Date()): string | null {
  for (const model of MEASURED_MODELS) {
    if (!(model.jobs ?? []).includes(job)) continue;
    if (isAvailableNow(model.identifier, now)) return model.identifier;
  }
  return null;
}

/**
 * The connector flags a row is allowed to declare: exactly the connectors this
 * model carried through a full round trip. A connector skill is dead on arrival
 * when no enabled row declares its flag, so this list is the difference between
 * a skill that runs and one the router refuses before it ever calls a model.
 */
export function measuredConnectorFlags(identifier: string | null | undefined): ConnectorKey[] {
  const measurement = measurementFor(identifier);
  return measurement?.connectorRoundTrip ? [...measurement.connectorRoundTrip] : [];
}

// ---------------------------------------------------------------------------
// Tier table: which model serves which role
// ---------------------------------------------------------------------------

/** The facts this module needs from an ai_models row. Kept narrow on purpose. */
export interface ModelRowFacts {
  id: number;
  identifier: string;
  enabled: boolean;
  routingGroup: string;
  /** ai_models.priority: higher is stronger, and it is what the picker lists first. */
  priority: number;
  taskRoles: readonly string[];
  capabilities: Readonly<Record<string, unknown>>;
}

/** Mirrors the router's own role rule: an empty role list keeps legacy "general". */
export function canServeRole(row: ModelRowFacts, role: AgentRole): boolean {
  const roles = row.taskRoles.length > 0 ? row.taskRoles : ["general"];
  if (roles.includes("general")) return true;
  if (role === "worker") return roles.includes("worker") || roles.includes("executor");
  return roles.includes(role);
}

export interface RoleTier {
  role: AgentRole;
  identifier: string | null;
  /** Arabic, because this text is shown to the person when nothing can serve the role. */
  reasonAr: string;
}

/**
 * The one model that should serve a role, or null with the reason in words.
 * A row qualifies only when it is enabled, in a live routing group, declares the
 * role, and a measurement says the provider actually answered it.
 */
export function resolveRoleTier(
  role: AgentRole,
  rows: readonly ModelRowFacts[],
  now: Date = new Date(),
): RoleTier {
  // Strongest first: priority descending is the same order the model picker shows,
  // so the tier the person sees and the tier the router uses cannot disagree.
  const eligible = rows
    .filter((row) => row.enabled && row.routingGroup !== "disabled" && canServeRole(row, role))
    .sort((a, b) => b.priority - a.priority || a.id - b.id);
  const measured = eligible.filter((row) => isMeasuredUsable(row.identifier));
  // A row whose daily allowance is spent is still the plan for later, so it stays
  // behind any row that can answer right now. Both are measured; only one is free.
  const available = measured.find((row) => isAvailableNow(row.identifier, now));
  const chosen = available ?? measured[0];
  if (chosen) return { role, identifier: chosen.identifier, reasonAr: "" };
  if (eligible.length === 0) {
    return {
      role,
      identifier: null,
      reasonAr: `مفيش موديل مفعّل بيعلن دور «${role}»، فالشغل ده مش هيتم صح. لازم صف موديل فيه الدور ده قبل ما نكمّل.`,
    };
  }
  const blocked = eligible.map((row) => `${row.identifier} (${measurementFor(row.identifier)?.state ?? "unmeasured"})`).join("، ");
  return {
    role,
    identifier: null,
    reasonAr: `الموديلات اللي بتعلن الدور ده مش بتشتغل على المفتاح الحالي: ${blocked}. محتاجين مفتاح شغال أو صف موديل تاني.`,
  };
}

// ---------------------------------------------------------------------------
// Capability gates
// ---------------------------------------------------------------------------

export type CapabilityKey = "tools" | "image_generation" | "montage" | "peer_agent" | "web_search" | "file_write";

export interface CapabilityFacts {
  /** The model that would run this turn, when the router already chose one. */
  modelIdentifier?: string | null;
  /** An enabled provider with an OpenAI-compatible images endpoint. */
  providerServesImages?: boolean;
  /** Active rows in suly_media_generation_models. */
  imageModelRows?: number;
  /** Enabled price rows for those media models. */
  imagePriceRows?: number;
  /**
   * Whether the catalog could be read at all.
   *
   * A count query that failed used to arrive here as zero rows, which the gate below reads as "no
   * image model configured" and removes the picture tool for. The person then hears that pictures
   * are off while an image model is active. Undefined means nobody asked; false means the query
   * failed, and a failed query is not a fact about the catalog.
   */
  imageCatalogKnown?: boolean;
  /** montage.render is wired to a real queue (it is not today). */
  montageRenderWired?: boolean;
  /** A peer transport exists for Instinct-to-Instinct messaging. */
  peerTransportReady?: boolean;
  /** A search key is configured for the platform. */
  searchKeyConfigured?: boolean;
  /** The file lands in the asker's own space and nobody else can see it. */
  writesIntoOwnScope?: boolean;
}

export interface GateDecision {
  capability: CapabilityKey;
  allowed: boolean;
  /** Stable machine code for logs and tests. */
  code: string;
  /** What the agent says instead of doing it. Arabic: it is shown to the person. */
  insteadAr: string;
}

const allow = (capability: CapabilityKey): GateDecision => ({ capability, allowed: true, code: "allowed", insteadAr: "" });

/**
 * What the person reads when a search cannot run on this deployment at all.
 *
 * It is a sentence about the system and only about the system. The one it replaces said the search
 * key was not configured, which read to the person as a statement about his own account - and on
 * 15 Dec it was said to an account holding eleven search keys. Whatever the mechanism turns out to
 * be, this sentence must never name his account: not his keys, not his vault, not his subscription.
 */
export const SEARCH_NOT_SET_UP_AR =
  "البحث الحي مش متظبط على السيرفر ده، فمش هأقولك معلومة حديثة كأني شفتها. هقولك إن ده محتاج بحث حي، وأديك اللي أعرفه من غير ما أختلق مصدر.";

/**
 * The exact condition under which the agent may use a capability, and what it
 * does instead when the condition is not met. Nothing here is a guess: every
 * denial names the missing piece, and the alternative is something the agent can
 * still do in the same turn.
 */
export function gateCapability(capability: CapabilityKey, facts: CapabilityFacts = {}): GateDecision {
  switch (capability) {
    case "tools": {
      // A missing measurement is our omission, not the model's fault, so it must not cost the
      // person their tools: the surface stays open and the gap is recorded instead (code
      // model_unmeasured, carried onto the step row and counted per day). Measured 2026-12-10:
      // five of the seven models that served turns had no row, so nine turns in ten could not use
      // a tool at all, and the "the tool is not available" complaints were one gate reading the
      // wrong model rather than a skill, vault or routing defect.
      //
      // Only a measurement that exists and says the model failed closes the gate. The risk of
      // opening it is bounded: the loop still checks the tool name against the registry, so a
      // hallucinated tool fails closed whatever this says, and a model that cannot follow the JSON
      // decision contract fails at parse and the pool moves on. The worst case is a worse turn,
      // never a wrong action.
      if (facts.modelIdentifier === null || facts.modelIdentifier === undefined || facts.modelIdentifier === "") {
        return {
          capability,
          allowed: false,
          code: "model_unknown",
          insteadAr: "معرفتش أتأكد إن الموديل اللي هيشتغل بينادي أدوات. هجاوبك بالنص بس، وأقولك صريح إن الجزء اللي محتاج أداة مش هينفع في الرد ده.",
        };
      }
      const measurement = measurementFor(facts.modelIdentifier);
      if (!measurement) {
        return { capability, allowed: true, code: "model_unmeasured", insteadAr: "" };
      }
      if (measurement.state !== "usable") {
        return {
          capability,
          allowed: false,
          code: `model_${measurement.state}`,
          insteadAr: "الموديل اللي شغال دلوقتي مش مقاس إنه بينادي أدوات. هجاوبك بالنص بس، وأقولك صريح إن الجزء اللي محتاج أداة مش هينفع من غير موديل بيشتغل مع الأدوات.",
        };
      }
      return allow(capability);
    }
    case "image_generation": {
      // Unknown is not off. The tool stays on the surface and the skill answers for itself, which is
      // the honest answer when the catalog could not be read: the skill refuses with its own sentence
      // if it truly cannot generate, and nothing here claims the feature is switched off.
      if (facts.imageCatalogKnown === false) return allow(capability);
      if (!facts.providerServesImages) {
        return {
          capability,
          allowed: false,
          code: "no_image_provider",
          insteadAr: "مفيش مزود عندنا بيولّد صور، فمش هدّعي إني عملت صورة. هجهزلك وصف الصورة كامل بالعربي والإنجليزي تقدر تحطه في أي أداة صور، وأقولك إيه اللي ناقص عشان التوليد يشتغل من هنا.",
        };
      }
      if ((facts.imageModelRows ?? 0) === 0 || (facts.imagePriceRows ?? 0) === 0) {
        return {
          capability,
          allowed: false,
          code: "image_model_not_configured",
          insteadAr: "المزود موجود بس موديل الصور أو سعره مش متسجلين، فالتوليد مش متاح. هجهزلك الوصف، ومحتاجين نسجل موديل الصور وسعره قبل ما ينفع أنفذ.",
        };
      }
      return allow(capability);
    }
    case "montage": {
      if (facts.montageRenderWired === true) return allow(capability);
      return {
        capability,
        allowed: false,
        code: "montage_render_not_wired",
        insteadAr: "محرك المونتاج مش متوصل بطابور تنفيذ هنا، فمش هقدر أطلع الفيديو. هجهزلك خطة اللقطات كاملة، وكل لقطة بمدتها وانتقالها، وتنفذها في الاستوديو.",
      };
    }
    case "peer_agent": {
      if (facts.peerTransportReady === true) return allow(capability);
      return {
        capability,
        allowed: false,
        code: "no_peer_transport",
        insteadAr: "مفيش قناة تواصل بين الوكلاء على السطح ده، فمش هبعت لحد عنك. هكتبلك الرسالة جاهزة، وتبعتهلها إنت.",
      };
    }
    case "web_search": {
      // A key is not a precondition. The chain has a free lane - Tavily's documented keyless mode and
      // the Bing News RSS feed - and runWebSearchOn uses it when the key is null, so refusing here
      // refused on a fact about his account while the system could do the work. A gate may refuse on
      // what the system can actually do, never on what his account happens to hold: the two are
      // different questions, and answering the second with the first is the original mistake in a
      // politer sentence. The key now decides which lane is spent, not whether a search is possible.
      if (facts.searchKeyConfigured === true) return allow(capability);
      return { capability, allowed: true, code: "keyless_search_lane", insteadAr: SEARCH_NOT_SET_UP_AR };
    }
    case "file_write": {
      if (facts.writesIntoOwnScope === true) return allow(capability);
      return {
        capability,
        allowed: false,
        code: "outside_own_scope",
        insteadAr: "الكتابة دي في مكان مش بتاعك لوحدك، فمش هعملها من غير موافقة. هجهز الملف وأوريك محتواه الأول، وبعد موافقتك أنفذ.",
      };
    }
  }
}

/** Maps one tool name onto the capability that gates it. Unknown tools keep the
 *  conservative answer: they need a usable model, nothing more. */
export function capabilityForTool(toolName: string): CapabilityKey {
  if (toolName.startsWith("montage.")) return "montage";
  // The media family's picture skills are the image path, so the same gate that refuses a picture
  // when no provider can serve one refuses these too, with the sentence that says what is missing.
  if (toolName.startsWith("media.image") || toolName.startsWith("image.") || toolName === "image_generate") return "image_generation";
  if (toolName === "web.search" || toolName === "web_search") return "web_search";
  // research.deep_search spends the same search key web.search does, and it used to fall through to
  // "tools" - so it was offered with no key check at all, and its failure arrived after the tool ran,
  // as a sentence about the person's own account ("no key for the search service") rather than as a
  // refusal before it started. Measured 15 Dec: a turn with six search keys in the vault was told it
  // had none, because the tool's own key chain failed and the mapper turned that into account state.
  if (toolName === "research.deep_search") return "web_search";
  if (toolName.startsWith("peer.") || toolName === "peer_message") return "peer_agent";
  return "tools";
}

export interface GatedTool {
  name: string;
  available: boolean;
  code: string;
  insteadAr: string;
}

/**
 * Applies the gates to the tool surface the planner sees. A gated tool comes back
 * unavailable with the reason attached, so the planner is never offered something
 * the platform cannot do, and the person gets a sentence instead of a dead end.
 */
export function gateToolSurface(
  tools: ReadonlyArray<{ name: string }>,
  facts: CapabilityFacts = {},
): { tools: GatedTool[]; blocked: GatedTool[] } {
  const gated = tools.map((tool) => {
    const decision = gateCapability(capabilityForTool(tool.name), facts);
    return { name: tool.name, available: decision.allowed, code: decision.code, insteadAr: decision.insteadAr };
  });
  return { tools: gated, blocked: gated.filter((tool) => !tool.available) };
}

/**
 * The sentence a refused capability owes the planner.
 *
 * A tool the gate removed used to be indistinguishable, from the inside, from a tool that never
 * existed: the planner saw a surface without it and no reason, wrote the best prose it could, and the
 * person read a vague answer or a withheld draft. Measured on the live picture turn, 15 Dec: the
 * capability gate blocked media.image_generate (no active image model row), the model answered in
 * prose, the reviewer withheld it, and the person got a sentence about not being sure instead of the
 * one thing we know - that the picture side is not configured.
 *
 * The sentence is the gate's own insteadAr: the same words the person would get, handed to the
 * planner as a fact it may use and may not contradict.
 */
/**
 * What the planner is told about capabilities the gate refused: the reason, never the wording.
 *
 * This used to carry `insteadAr` - the sentence written for the person - with a comment saying it was
 * "handed to the planner as a fact it may use and may not contradict". On 17 Dec a planner that found
 * nothing better repeated that sentence, and a message about a broken boiler was answered with the
 * montage line, in Arabic only: in English the same Arabic text sat in the surface unread. The sentence
 * reaches the person through refusedOnlyAskedCapability, which fires when the turn asked for that
 * capability by name, and through nothing else.
 *
 * The rule: the reason goes to the planner, the wording goes to the person. Nothing said to the person
 * enters a stage that takes a decision.
 */
export function blockedCapabilityNotes(blocked: ReadonlyArray<GatedTool>): string[] {
  return blocked.map((entry) => `${entry.name} (${entry.code})`);
}

/**
 * The tools a message is matched against, and nothing when no route matched.
 *
 * `route.source = "none"` means nothing matched the request, and a matcher still returned ten
 * unrelated tools - drive.file_metadata, course.*, github.* for a message about a boiler. Ten wrong
 * hints steer a decision more than none do, so no route means no candidates.
 */
export function schemaToolsFor<T extends { name: string }>(
  message: string,
  tools: ReadonlyArray<T>,
  source: string | null | undefined,
  limit: number,
  match: (message: string, tools: ReadonlyArray<T>, limit: number) => Array<{ name: string }>,
): T[] {
  if (String(source ?? "none") === "none") return [];
  const names = new Set(match(message, tools, limit).map((tool) => tool.name));
  return tools.filter((tool) => names.has(tool.name));
}

/**
 * When the turn asked for exactly one kind of work and the gate refused all of it.
 *
 * The planner is not asked in that case: there is nothing for it to choose, and the honest answer is
 * the gate's sentence rather than a model's paraphrase of an empty surface. A turn that asked for
 * several things keeps its planner, because the other things may still be doable.
 */
export function refusedOnlyAskedCapability(
  asked: ReadonlyArray<string>,
  blocked: ReadonlyArray<GatedTool>,
): { refused: boolean; sentence: string; code: string } {
  const askedSet = [...new Set(asked.filter((name) => name.length > 0))];
  if (askedSet.length === 0) return { refused: false, sentence: "", code: "" };
  const byName = new Map(blocked.map((entry) => [entry.name, entry]));
  if (!askedSet.every((name) => byName.has(name))) return { refused: false, sentence: "", code: "" };
  const first = byName.get(askedSet[0])!;
  const sentence = typeof first.insteadAr === "string" && first.insteadAr.trim().length > 0 ? first.insteadAr.trim() : "";
  if (sentence.length === 0) return { refused: false, sentence: "", code: first.code };
  return { refused: true, sentence, code: first.code };
}

/**
 * The connector tools a turn keeps, whatever the capability gate says about the model.
 *
 * Measured 13 Dec 18:45: a read turn built its surface on a model identifier that was null, the gate
 * answered model_unknown, and every tool needing a model was closed — leaving the image tools and
 * nothing else. The planner still asked for connected_app.read, the loop answered unknown_tool, and
 * the person read "the service is under pressure" for a tool we had hidden from our own planner.
 *
 * What makes a connector tool safe is its executor, not the gate: it refuses unless the service and
 * the intent match the words in the message, a write needs an approval bound to the request, and a
 * read changes nothing. So when the turn carries a connector request, its tool stays on the surface.
 */
export function keepConnectorToolsAvailable<T extends { name: string }>(
  tools: ReadonlyArray<T>,
  request: { toolkit: string; intent: "read" | "write" } | null,
  gated: ReadonlyArray<{ name: string; available: boolean }>,
): T[] {
  const gateByName = new Map(gated.map((entry) => [entry.name, entry]));
  return tools.map((tool) => {
    const gate = gateByName.get(tool.name);
    const connectorTool = request
      && (tool.name === "connected_app.read" || tool.name === "connected_app.write" || tool.name === "connected_app.read_multiple");
    if (connectorTool) {
      const wanted = tool.name === "connected_app.read_multiple"
        ? true
        : request!.intent === (tool.name === "connected_app.write" ? "write" : "read");
      if (wanted) return { ...tool, available: true };
    }
    return gate && !gate.available ? { ...tool, available: false } : tool;
  });
}

// ---------------------------------------------------------------------------
// Execution boundary: when the agent acts, when it prepares, when it asks
// ---------------------------------------------------------------------------

export type ActionBoundary = "proceed" | "prepare_and_show" | "ask";

export interface ActionFacts {
  effect: "read" | "write";
  /** Someone other than the asker will see the result: send, share, invite, comment, publish, commit. */
  reachesOtherPeople: boolean;
  spendsMoney: boolean;
  /** Login, profile, permissions, connected accounts, subscription. */
  changesAccount: boolean;
  /** Can be undone by the agent without asking anyone. */
  reversible: boolean;
  /** Every field the action needs is present and unambiguous. */
  fieldsComplete: boolean;
}

export interface BoundaryDecision {
  boundary: ActionBoundary;
  /** Arabic sentence the agent says when it stops. Empty when it proceeds. */
  messageAr: string;
}

/**
 * His own rules, in the order they win:
 *   1. A read that changes nothing and spends nothing runs on its own.
 *   2. A write that someone else will see is prepared and shown, in full, before it goes.
 *   3. Anything that spends money, changes the account, or cannot be undone stops and asks,
 *      naming the exact thing it is about to do.
 *   4. A write with a missing or ambiguous field asks one question instead of guessing.
 * Rule 3 outranks rule 2: an irreversible cross-user action asks rather than prepares.
 */
export function resolveActionBoundary(facts: ActionFacts): BoundaryDecision {
  if (!facts.fieldsComplete) {
    return {
      boundary: "ask",
      messageAr: "محتاجة حاجة واحدة ناقصة قبل ما أنفذ، ومش هخمن فيها: قولي القيمة بالظبط وأنا أكمّل.",
    };
  }
  if (facts.spendsMoney) {
    return {
      boundary: "ask",
      messageAr: "ده بيصرف فلوس، فمش هعمله من غير موافقتك. هوريك المبلغ بالظبط الأول.",
    };
  }
  if (facts.changesAccount) {
    return {
      boundary: "ask",
      messageAr: "ده بيغيّر في حسابك أو صلاحياتك، فمش هعمله لوحدي. هقولك الخطوات بالظبط وتوافق أو تنفذها إنت.",
    };
  }
  if (facts.effect === "write" && !facts.reversible) {
    return {
      boundary: "ask",
      messageAr: "الحاجة دي مالهاش رجعة، فمش هعملها من غير ما أسألك. هقولك بالظبط هعمل إيه، وأنت تقرر.",
    };
  }
  if (facts.effect === "write" && facts.reachesOtherPeople) {
    return {
      boundary: "prepare_and_show",
      messageAr: "هجهزها وأوريك النص والمستلمين بالكامل قبل ما تتبعت، ومش هتبعت غير لما تقول ابعت.",
    };
  }
  return { boundary: "proceed", messageAr: "" };
}

// ---------------------------------------------------------------------------
// Fallback order and the honest refusal
// ---------------------------------------------------------------------------

export interface FallbackCandidate {
  identifier: string;
  /** Which routing group the row sits in. */
  routingGroup: string;
  /** Whether this row declares the role the request needs. */
  declaresRole: boolean;
}

export interface FallbackPlan {
  /** Identifiers in the order they should be tried. */
  chain: string[];
  /** Arabic refusal when the chain is empty. Null when something can serve the request. */
  refusalAr: string | null;
}

/**
 * Order: measured-usable free_race rows that declare the role, then measured-usable
 * paid_fallback rows, then nothing. A row that no measurement backs is never in the
 * chain, because a model that answers 429 does not answer the person.
 */
export function resolveFallbackPlan(
  candidates: readonly FallbackCandidate[],
  options: { paidFallbackEnabled?: boolean; capabilityAr?: string } = {},
): FallbackPlan {
  const usable = candidates.filter((candidate) => candidate.declaresRole && isMeasuredUsable(candidate.identifier));
  const primary = usable.filter((candidate) => candidate.routingGroup === "free_race").map((candidate) => candidate.identifier);
  const secondary = options.paidFallbackEnabled === false
    ? []
    : usable.filter((candidate) => candidate.routingGroup === "paid_fallback").map((candidate) => candidate.identifier);
  const chain = [...new Set([...primary, ...secondary])];
  if (chain.length > 0) return { chain, refusalAr: null };
  const capability = options.capabilityAr ? ` لـ${options.capabilityAr}` : "";
  return {
    chain,
    refusalAr: `مفيش موديل شغال عندنا يقدر ينفّذ الطلب ده${capability} دلوقتي، ومش هرد عليك بجواب ناقص وأقولك إنه تم. اللي ناقص: موديل مفعّل ومقاس إنه شغال على مفتاح شغال.`,
  };
}

// ---------------------------------------------------------------------------
// Configuration drift
// ---------------------------------------------------------------------------

/**
 * Warnings for the log, not for the person: a row that is switched on but that the
 * provider refuses, a role nobody can serve, and a capability flag that no
 * measurement backs. The router keeps running; this is how the drift becomes
 * visible instead of turning into a silent failure at request time.
 */
export function describeRoutingConflicts(rows: readonly ModelRowFacts[]): string[] {
  const warnings: string[] = [];
  for (const row of rows) {
    if (!row.enabled) continue;
    const measurement = measurementFor(row.identifier);
    if (measurement && measurement.state !== "usable") {
      warnings.push(`enabled model ${row.identifier} is measured ${measurement.state} (http ${measurement.http}); it will fail every request it serves`);
      continue;
    }
    if (!measurement) {
      warnings.push(`enabled model ${row.identifier} has no measurement; add one to routing_policy.ts before trusting it`);
      continue;
    }
    const declared = Object.entries(row.capabilities).filter(([, value]) => value === true).map(([key]) => key);
    const unbacked = declared.filter((key) => key !== "chat" && key !== "read" && key !== "tools" && !(measurement.connectorRoundTrip ?? []).includes(key as ConnectorKey));
    if (unbacked.length > 0) {
      warnings.push(`enabled model ${row.identifier} declares ${unbacked.join(",")} with no measurement behind it`);
    }
    // The other direction costs just as much: a connector measured but not declared
    // leaves every skill for it refused before the model is even called.
    const missing = measuredConnectorFlags(row.identifier).filter((connector) => row.capabilities[connector] !== true);
    if (missing.length > 0) {
      warnings.push(`enabled model ${row.identifier} is measured on ${missing.join(",")} but does not declare it, so those connector requests are refused`);
    }
  }
  const roles: AgentRole[] = ["chat", "planner", "worker", "reviewer", "summarizer"];
  for (const role of roles) {
    const tier = resolveRoleTier(role, rows);
    if (tier.identifier === null) warnings.push(`no usable model serves role ${role}`);
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// A stage whose prompt names the tools cannot be served by a model that answers
// with a tool call.
//
// Measured 2026-12-10 against Groq. The request carries no tools array and no
// tool_choice anywhere in this codebase: openCandidateOnce sends model, messages,
// temperature, max_tokens, stream and stream_options and nothing else. Given a prompt
// that lists tools, a gpt-oss model writes a native tool call as the body of its answer,
// and Groq's harmony parser kills the stream with code tool_use_failed - "Tool choice is
// none, but model called a tool" - after HTTP 200, so the attempt is spent and the
// stage gets nothing. gpt-oss-20b 4/4 attempts, gpt-oss-safeguard-20b 1/1,
// gpt-oss-120b 2/4. Every other model in the order writes the same intent as text,
// which the stage parses or ignores.
//
// So this is routing, not a retry: those rows keep the stages that never mention tools.
// ---------------------------------------------------------------------------

const TOOL_ATTEMPTING_PATTERNS: readonly RegExp[] = [/gpt-oss/i];

/** True when this identifier is known to answer a tool-less request with a tool call. */
export function attemptsToolsUnasked(modelIdentifier: string | null | undefined): boolean {
  if (!modelIdentifier) return false;
  return TOOL_ATTEMPTING_PATTERNS.some((pattern) => pattern.test(modelIdentifier));
}

/** The stages whose prompt lists the tools by name. Today that is the planner alone. */
export const TOOL_LISTING_ROLES: readonly AgentRole[] = ["planner"];

/**
 * Whether a model may serve a stage at all, before its declared roles are considered.
 *
 * Two different refusals live here, and they are different facts:
 *   * a model that answers an unasked question with a tool call cannot serve a stage whose
 *     prompt lists tools, because the provider kills the stream after HTTP 200;
 *   * a model whose own ceiling cannot carry the stage's output floor cannot serve it either,
 *     because the request is refused before a token is generated. That is a per-key number
 *     (model_output_caps.ts), not a property of the model, so it is read fresh on every call.
 *
 * The floor gate here answers only the half of the question that does not move: a bucket that
 * cannot hold the floor with no prompt at all, or a declared maximum below it, can never carry
 * this stage. What the prompt costs is a fact about the request, not about the model, so it is
 * measured on the real messages at the moment of the attempt (see the planner loop in
 * index.ts). A stored prompt size would be a gate that silently stops firing the day the
 * prompt changes, and nobody would notice until a model was being refused again.
 */
export function mayServeStage(
  modelIdentifier: string | null | undefined,
  role: AgentRole,
  context: { promptTokens?: number } = {},
): boolean {
  if (TOOL_LISTING_ROLES.includes(role) && attemptsToolsUnasked(modelIdentifier)) return false;
  if (TOOL_LISTING_ROLES.includes(role)) {
    const floor = outputFloorFor(modelIdentifier);
    // A caller that already holds the real prompt gets the exact verdict. A pool build does
    // not, and is refused only on what the ceiling cannot do even with an empty prompt.
    const promptTokens = context.promptTokens ?? 0;
    if (!carriesStage(modelIdentifier, promptTokens, floor).carries) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Loading the order, without letting one job decide the fate of the other four.
//
// The router asks suly_service_model_order for every job in one batch and used to fail the
// whole turn - a 500 to the person - if any single one of them errored. Measured
// 2026-12-10: the resolver raises EMPTY_JOB when a job has no enabled, resolvable model,
// so a job nobody can serve would have taken down plain chat as well.
//
// The order is a preference, not a gate: orderModelsByRoute already falls back to catalog
// priority for a role with no assignment. So the right response to a failed job is to drop
// that job's preference and keep the turn, and to say in the log which job was dropped and
// why. Only the catalog itself failing - models or providers - still stops the turn, because
// without it there is nothing to route to.
// ---------------------------------------------------------------------------

export interface OrderResultLike {
  /** The rows the resolver returned, when it returned any. Unread here: this decides fate, not content. */
  data?: unknown;
  error?: { code?: string | null; message?: string | null } | null;
}

export interface DroppedOrderJob {
  job: string;
  code: string;
  message: string;
}

/** The jobs whose order call failed, in the order they were asked for. */
export function droppedOrderJobs(jobs: readonly string[], results: readonly OrderResultLike[]): DroppedOrderJob[] {
  const dropped: DroppedOrderJob[] = [];
  jobs.forEach((job, index) => {
    const error = results[index]?.error;
    if (!error) return;
    dropped.push({
      job,
      code: String(error.code ?? ""),
      message: String(error.message ?? ""),
    });
  });
  return dropped;
}

/**
 * Whether the turn can go on. A failed order call never stops it; a failed catalog does,
 * because there is then no model to route to at all.
 */
export function orderLoadDecision(
  catalogError: { message?: string | null } | null | undefined,
  jobs: readonly string[],
  results: readonly OrderResultLike[],
): { proceed: boolean; dropped: DroppedOrderJob[] } {
  const dropped = droppedOrderJobs(jobs, results);
  return { proceed: !catalogError, dropped };
}
