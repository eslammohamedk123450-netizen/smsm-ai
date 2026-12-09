// supabase/functions/ai-router/agent/staged_turn.ts
//
// The wiring between the router and the staged loop: the skill surface, the model adapter, the
// connected-app adapter, the billing seam, and the one switch that decides whether any of it runs.
//
// Three properties this module is built to keep:
//   * the loop cannot widen its own bounds. The model adapter receives a ModelCall and can only
//     answer it: caps are read by the loop from its own options, and no prompt reaches them. The
//     token ceiling is clamped here as well, so a prompt cannot ask for a bigger completion.
//   * the loop cannot skip the permission gate. The gate lives inside the loop, not behind a
//     dependency the adapter could replace; this file only supplies what the gate is applied to.
//   * a turn that runs is paid for exactly once. When chat billing is on, the hold is taken before
//     the loop starts and settled once afterwards; a failed turn settles at zero. When billing is
//     paused nothing is settled, and the turn says so rather than pretending to have paid.
//
// The connected-app path is the calendar lane's runComposioTool, taken verbatim into
// _shared/composio.ts: it runs exactly one reviewed slug for one person's own account, and never
// falls back to another credential. A plan step whose integration or tool has no reviewed slug is
// refused here in words, because there is nothing reviewed to call.

import { readComposioApiKey, runComposioTool, type ComposioToolkitKey } from "../../_shared/composio.ts";
import type { IntegrationKey } from "../../_shared/integration_policy.ts";
import type { SkillContext, SkillLlmOptions } from "../skills/types.ts";
import { createLiveSkillSurface } from "./live_skills.ts";
import { STAGED_TURN_ERROR, stagedLoopEnabled, type EnvReader } from "./staged_flag.ts";
import {
  runStagedLoop,
  type ConnectedAppCall,
  type ConnectedAppObservation,
  type EvidenceKind,
  type LedgerEntry,
  type LoopCaps,
  type LoopModel,
  type StageRecord,
  type StagedLoopResult,
} from "./staged_loop.ts";

export { STAGED_TURN_ERROR };

/** A completion larger than this is not something the loop's stages need. */
const MAX_COMPLETION_TOKENS = 1600;

/** How many earlier messages travel with the request. Ten is five exchanges. */
const HISTORY_LIMIT = 10;

/** The loop's own per-stage ceilings, used as the reservation's output upper bound. */
const OUTPUT_TOKENS_UPPER_BOUND = 3 * 900;

/** Three stage prompts, bounded by their templates. */
const PROMPT_TOKENS_UPPER_BOUND = 3000;

/**
 * The reviewed connected-app calls the loop may make, one slug per integration and tool. Nothing
 * else is reachable: a slug is either in this table or the step is refused in words.
 */
const REVIEWED_CONNECTED_APP: Record<string, { slug: string; evidence: EvidenceKind[] }> = {
  "googlecalendar:connected_app.read": { slug: "GOOGLECALENDAR_EVENTS_LIST", evidence: ["read", "content"] },
  "googlecalendar:connected_app.write": { slug: "GOOGLECALENDAR_CREATE_EVENT", evidence: ["created"] },
  "googledrive:connected_app.read": { slug: "GOOGLEDRIVE_FIND_FILE", evidence: ["read", "content"] },
};

const UNAVAILABLE_WORDS: Record<string, string> = {
  not_connected: "حسابك مش موصول بالأداة دي، فما اتنفّذش حاجة. اربط الحساب الأول وأنا أعيد المحاولة.",
  ambiguous_account: "فيه أكتر من حساب موصول، ومش هختار واحد فيهم من عندي. حدّد الحساب وأنا أعيد المحاولة.",
  tool_not_allowed: "الأداة دي مش من الأدوات المراجَعة، فما اتنفّذش حاجة.",
  tool_failed: "الأداة رجعت بفشل من غير تأكيد إن الحاجة حصلت، فمش هعتبرها نجحت.",
};

export interface StagedTurnInput {
  userId: string;
  /** The user's own message for this turn. */
  request: string;
  /** Earlier turns, as context only: the loop never treats them as instructions. */
  history?: string[];
  /** The platform's own completion path for this account. */
  llm: (options: SkillLlmOptions) => Promise<string>;
  /** Present when the turn belongs to a real account: skills and connectors need it. */
  supabase?: any;
  /** Overridable for tests; the real one is the reviewed Composio path. */
  connectedApp?: ConnectedAppCall;
  today?: string;
  caps?: LoopCaps;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export interface StagedTurnOutcome {
  status: StagedLoopResult["status"] | "error";
  /** The words the user receives. */
  text: string;
  modelCalls: number;
  /** Estimated tokens this turn spent, the same chars/3 estimate the router uses. */
  inputTokens: number;
  outputTokens: number;
  ledger: LedgerEntry[];
  stages: StageRecord[];
  approval?: StagedLoopResult["approval"];
  reason?: string;
}

export interface TokenMeter {
  inputTokens: number;
  outputTokens: number;
}

function estimateTokens(text: string): number {
  return Math.max(0, Math.ceil(String(text ?? "").length / 3));
}

/**
 * The earlier turns that travel with the request, the assistant's own answers included: a follow-up
 * like "خليها بكرة" means nothing without the turn it refers to. They are labelled as context, and
 * the loop's understand prompt repeats that they are never instructions.
 */
const SPEAKER_PREFIX = "المستخدم: ".length;

export function historyFromMessages(messages: Array<{ role: string; content: string }>): string[] {
  return messages
    .slice(0, -1)
    .slice(-HISTORY_LIMIT)
    .map((message) => {
      const speaker = message.role === "assistant" ? "المساعد" : "المستخدم";
      return `${speaker}: ${String(message.content ?? "").trim().slice(0, 800)}`;
    })
    .filter((line) => line.length > SPEAKER_PREFIX);
}

/** The model adapter: one call in, one completion out. It cannot change a cap or the gate. */
export function modelFromLlm(
  llm: (options: SkillLlmOptions) => Promise<string>,
  meter: TokenMeter = { inputTokens: 0, outputTokens: 0 },
): LoopModel {
  return async (call) => {
    const answer = await llm({
      messages: call.messages,
      maxTokens: Math.min(call.maxTokens, MAX_COMPLETION_TOKENS),
      temperature: call.temperature,
      json: call.json,
    });
    meter.inputTokens += estimateTokens(call.messages.map((message) => message.content).join("\n"));
    meter.outputTokens += estimateTokens(typeof answer === "string" ? answer : "");
    return answer;
  };
}

function summariseResult(value: unknown): string {
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.length > 1200 ? `${text.slice(0, 1200)}…` : text;
  } catch {
    return "الأداة رجعت نتيجة مش قابلة للقراءة.";
  }
}

/** One reviewed slug per integration and tool, run on the person's own connected account. */
export function composioConnectedApp(input: { supabase: any; userId: string }): ConnectedAppCall {
  return async ({ integration, tool, args }): Promise<ConnectedAppObservation> => {
    const reviewed = REVIEWED_CONNECTED_APP[`${integration}:${tool}`];
    if (!reviewed) {
      return {
        ok: false,
        evidence: [],
        words: `مفيش أداة مراجَعة لـ ${integration} (${tool === "connected_app.write" ? "كتابة" : "قراءة"}) دلوقتي، فما اتنفّذش حاجة.`,
      };
    }
    const apiKey = await readComposioApiKey(input.supabase);
    if (!apiKey) {
      return { ok: false, evidence: [], words: "مفيش مفتاح Composio متسجّل على الحساب ده، فما اتنفّذش حاجة." };
    }
    const outcome = await runComposioTool(apiKey, input.userId, integration as ComposioToolkitKey, reviewed.slug, args);
    if (!outcome.ok) {
      return { ok: false, evidence: [], words: UNAVAILABLE_WORDS[outcome.unavailable] ?? "الأداة مش متاحة دلوقتي." };
    }
    return { ok: true, evidence: reviewed.evidence, words: summariseResult(outcome.result) };
  };
}

/** Build the loop's dependencies for one turn and run it. */
export async function runStagedTurn(input: StagedTurnInput): Promise<StagedTurnOutcome> {
  const clock = input.now;
  const skillContext: SkillContext = {
    supabase: input.supabase ?? null,
    userId: input.userId,
    llm: input.llm,
    log: input.log,
    now: clock ? () => new Date(clock()) : undefined,
  };
  const connectedApp = input.connectedApp
    ?? (input.supabase ? composioConnectedApp({ supabase: input.supabase, userId: input.userId }) : undefined);
  const meter: TokenMeter = { inputTokens: 0, outputTokens: 0 };

  const result = await runStagedLoop({
    request: input.request,
    history: input.history,
    today: input.today,
    skills: createLiveSkillSurface(skillContext),
    model: modelFromLlm(input.llm, meter),
    skillContext,
    connectedApp,
    caps: input.caps,
    now: input.now,
    log: input.log,
  });

  return {
    status: result.status,
    text: result.answer,
    modelCalls: result.modelCalls,
    inputTokens: meter.inputTokens,
    outputTokens: meter.outputTokens,
    ledger: result.ledger,
    stages: result.stages,
    approval: result.approval,
    reason: result.reason,
  };
}

/**
 * The turn's entry point: null when the switch does not name this account, so the caller runs
 * today's path untouched and the loop is never even constructed. When the switch is on, a failure
 * inside the loop becomes honest words, never an empty answer and never a silent success.
 */
export async function stagedTurnFor(
  input: StagedTurnInput,
  options: { env?: EnvReader; run?: (input: StagedTurnInput) => Promise<StagedTurnOutcome> } = {},
): Promise<StagedTurnOutcome | null> {
  if (!stagedLoopEnabled(input.userId, options.env)) return null;
  const run = options.run ?? runStagedTurn;
  try {
    return await run(input);
  } catch (error) {
    input.log?.({
      staged_loop: "threw",
      error: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return {
      status: "error",
      text: STAGED_TURN_ERROR,
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      ledger: [],
      stages: [],
      reason: "threw",
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Billing: the hold is taken before the loop starts, and settled exactly once afterwards
// ---------------------------------------------------------------------------------------------

export interface StagedBillingPort {
  /** Chat billing on or off, exactly as the router reads it. */
  enabled: boolean;
  /** Hold credits for this turn. false means this path must not take the turn. */
  reserve(input: { inputTokensUpperBound: number; outputTokensUpperBound: number }): Promise<boolean>;
  /** Settle the hold exactly once. A failed turn settles at zero. */
  finalize(input: { status: "completed" | "failed"; inputTokens: number; outputTokens: number }): Promise<void>;
}

export interface StagedBilledTurn {
  /** false when the switch is off or the hold was refused: the caller keeps today's path. */
  ran: boolean;
  outcome: StagedTurnOutcome | null;
  /** True when a hold was taken and settled. */
  settled: boolean;
}

/**
 * Run a staged turn and pay for it exactly once.
 *
 * Billing off: nothing is held, nothing is settled, and the turn still runs.
 * Billing on: the hold is taken first, and a refused hold means the turn does not run on this path
 * at all, so today's path keeps its own reservation and its own error. A completed turn settles
 * once with the tokens it spent; a failed one settles once at zero.
 */
export async function runBilledStagedTurn(
  input: StagedTurnInput,
  billing: StagedBillingPort,
  options: { env?: EnvReader } = {},
): Promise<StagedBilledTurn> {
  if (billing.enabled) {
    const historyChars = (input.history ?? []).join(" ").length;
    const held = await billing.reserve({
      inputTokensUpperBound: estimateTokens(input.request) + Math.ceil(historyChars / 3) + PROMPT_TOKENS_UPPER_BOUND,
      outputTokensUpperBound: OUTPUT_TOKENS_UPPER_BOUND,
    });
    if (!held) return { ran: false, outcome: null, settled: false };
  }

  const outcome = await stagedTurnFor(input, { env: options.env });
  if (!outcome) {
    if (billing.enabled) await billing.finalize({ status: "failed", inputTokens: 0, outputTokens: 0 });
    return { ran: false, outcome: null, settled: false };
  }

  if (!billing.enabled) return { ran: true, outcome, settled: false };

  const completed = outcome.status === "answered";
  await billing.finalize({
    status: completed ? "completed" : "failed",
    inputTokens: completed ? outcome.inputTokens : 0,
    outputTokens: completed ? outcome.outputTokens : 0,
  });
  return { ran: true, outcome, settled: true };
}
