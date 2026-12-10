// supabase/functions/ai-router/agent/routing_policy.ts
//
// One place answers the three routing questions the router used to answer in
// scattered branches: which model serves which role, which capability the agent
// may use, and where it must stop and ask the person instead of acting.
//
// Every "usable" state below was measured against this project's own provider key
// on 2026-12-09, through the same endpoint the router calls. A vendor page is not
// evidence and is never used here. Each measurement is kept beside its identifier
// so the next person can re-run it instead of trusting this file.
//
// This module is pure: no imports, no database calls, no environment reads. The
// caller supplies what it knows, so the policy can be tested on its own.

export type AgentRole = "chat" | "planner" | "worker" | "reviewer" | "summarizer";

export type MeasuredState =
  /** Answered 200 and, where tested, returned a real tool call. */
  | "usable"
  /** 429 quota exhausted on this key. Not a temporary condition. */
  | "quota_blocked"
  /** 503 high demand at test time. Temporary by definition. */
  | "capacity"
  /** 404: the provider does not serve it to this key at all. */
  | "absent"
  /** The key serves it, but this project has no model row, so the router cannot pick it. */
  | "no_row";

export interface ModelMeasurement {
  identifier: string;
  state: MeasuredState;
  http: number;
  /** True only where a function schema produced a real tool_calls reply. */
  toolCalls: boolean;
  /**
   * Connectors this model carried through a full round trip on the project's key:
   * a search call, a fetch call using an id from the search result, and a final
   * answer that quoted a fact only the fetched payload contained. A connector not
   * listed here has not been proven and must not be declared on the row.
   */
  connectorRoundTrip?: readonly ConnectorKey[];
  note: string;
}

export type ConnectorKey = "gmail" | "google_drive" | "github";

export const CONNECTOR_KEYS: readonly ConnectorKey[] = ["gmail", "google_drive", "github"];

export const MEASURED_ON = "2026-12-09";

export const MEASURED_MODELS: readonly ModelMeasurement[] = [
  { identifier: "gemini-3.5-flash-lite", state: "usable", http: 200, toolCalls: true, connectorRoundTrip: ["gmail", "google_drive", "github"], note: "model row 3; chat, the tool loop, and all three connector round trips answered" },
  { identifier: "gemini-3.6-flash", state: "usable", http: 200, toolCalls: true, connectorRoundTrip: ["gmail"], note: "model row 6; chat, the tool loop and the Gmail round trip answered; Drive and GitHub were cut off by the free-tier quota before they could be measured" },
  { identifier: "gemini-3.8-flash", state: "quota_blocked", http: 429, toolCalls: false, note: "model row 4; one 200 early in the day, then quota exhausted, repeatable 429" },
  { identifier: "gemini-3.1-pro-preview", state: "quota_blocked", http: 429, toolCalls: false, note: "pro class is outside this key's quota" },
  { identifier: "gemini-pro-latest", state: "quota_blocked", http: 429, toolCalls: false, note: "pro class is outside this key's quota" },
  { identifier: "gemini-2.5-flash", state: "absent", http: 404, toolCalls: false, note: "not served to this key" },
  { identifier: "gemini-3.1-flash-lite", state: "capacity", http: 503, toolCalls: false, note: "high demand, no answer" },
  { identifier: "gemini-3.1-flash-image", state: "quota_blocked", http: 429, toolCalls: false, note: "image generation is outside this key's quota" },
  { identifier: "gemini-3-pro-image", state: "quota_blocked", http: 429, toolCalls: false, note: "image generation is outside this key's quota" },
  { identifier: "text-embedding-3-small", state: "absent", http: 404, toolCalls: false, note: "no embedding model is reachable through the provider's OpenAI-compatible path" },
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
export function resolveRoleTier(role: AgentRole, rows: readonly ModelRowFacts[]): RoleTier {
  // Strongest first: priority descending is the same order the model picker shows,
  // so the tier the person sees and the tier the router uses cannot disagree.
  const eligible = rows
    .filter((row) => row.enabled && row.routingGroup !== "disabled" && canServeRole(row, role))
    .sort((a, b) => b.priority - a.priority || a.id - b.id);
  const measured = eligible.find((row) => isMeasuredUsable(row.identifier));
  if (measured) return { role, identifier: measured.identifier, reasonAr: "" };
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
 * The exact condition under which the agent may use a capability, and what it
 * does instead when the condition is not met. Nothing here is a guess: every
 * denial names the missing piece, and the alternative is something the agent can
 * still do in the same turn.
 */
export function gateCapability(capability: CapabilityKey, facts: CapabilityFacts = {}): GateDecision {
  switch (capability) {
    case "tools": {
      if (!isMeasuredUsable(facts.modelIdentifier)) {
        const state = measurementFor(facts.modelIdentifier)?.state ?? "unmeasured";
        return {
          capability,
          allowed: false,
          code: `model_${state}`,
          insteadAr: "الموديل اللي شغال دلوقتي مش مقاس إنه بينادي أدوات. هجاوبك بالنص بس، وأقولك صريح إن الجزء اللي محتاج أداة مش هينفع من غير موديل بيشتغل مع الأدوات.",
        };
      }
      return allow(capability);
    }
    case "image_generation": {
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
        insteadAr: "مفيش قناة تواصل بين الوكلاء في التطبيق ده، فمش هبعت لحد عنك. هكتبلك الرسالة جاهزة، وتبعتهلها إنت.",
      };
    }
    case "web_search": {
      if (facts.searchKeyConfigured === true) return allow(capability);
      return {
        capability,
        allowed: false,
        code: "no_search_key",
        insteadAr: "مفيش مفتاح بحث حي متظبط، فمش هقولك معلومة حديثة كأني شفتها. هقولك إن ده محتاج بحث حي، وأديك اللي أعرفه من غير ما أختلق مصدر.",
      };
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
      messageAr: "محتاج حاجة واحدة ناقصة قبل ما أنفذ، ومش هخمن فيها: قولي القيمة بالظبط وأنا أكمّل.",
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
