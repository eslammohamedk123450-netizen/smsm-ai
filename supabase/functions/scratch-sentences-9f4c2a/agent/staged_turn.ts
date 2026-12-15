// supabase/functions/ai-router/agent/staged_turn.ts
//
// The wiring between the router and the staged loop: the skill surface, the model adapter, the
// billing seam, and the one switch that decides whether any of it runs.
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
// There is no connected-app adapter here on purpose. Reaching his mail, calendar, files or repos
// happens inside a skill, through that family's own executor and its own reviewed allowlist, so this
// file carries no slug table and no call logic of its own: it builds the skill context, hands it to
// the registry's runner, and reports what came back. When a family needs something from the context
// that this file cannot supply, the loop fails in the family's own words instead of working around
// it, and the gap is reported rather than patched here.

import { isConnectorApprovalBoundToRequest } from "../../_shared/connector_approval.ts";
import type { SkillContext, SkillLlmOptions } from "../skills/types.ts";
import { createLiveSkillSurface } from "./live_skills.ts";
import {
  HEAD_CALL_MAX_TOKENS,
  HEAD_CAPS,
  PROMPT_TOKENS_PER_CALL,
  runHeadTurn,
  type HeadModel,
  type HeadStageRecord,
} from "./head.ts";
import type { StepView } from "./steps.ts";
import { STAGED_TURN_ERROR, stagedLoopEnabled, type EnvReader } from "./staged_flag.ts";
import {
  runStagedLoop,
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

/**
 * The reservation, derived from the head's own cap rather than written out here: the most the turn
 * can ask for is its cap times the per-call ceiling, and the most its prompts can carry is the cap
 * times the per-call estimate. Raising the cap is one number in `head.ts`; the hold follows.
 *
 * The hold is an upper bound only. What the turn is charged is the tokens it actually spent, so a
 * turn that uses two of its six calls is settled on two.
 */
const OUTPUT_TOKENS_UPPER_BOUND = HEAD_CAPS.modelCalls * HEAD_CALL_MAX_TOKENS;
const PROMPT_TOKENS_UPPER_BOUND = HEAD_CAPS.modelCalls * PROMPT_TOKENS_PER_CALL;

export interface StagedTurnInput {
  userId: string;
  /** The user's own message for this turn. */
  request: string;
  /**
   * What he works on, in his own words, from the profile context the router already loaded. The
   * vague-search question offers these instead of asking him to name something he has not named.
   */
  productChoices?: string[];
  /** Earlier turns, as context only: the loop never treats them as instructions. */
  history?: string[];
  /** The platform's own completion path for this account. */
  llm: (options: SkillLlmOptions) => Promise<string>;
  /** Present when the turn belongs to a real account: skills and connectors need it. */
  supabase?: any;
  /**
   * The platform's own approval for this exact request, when the router has one. The loop never
   * mints one: a skill that writes stops at a preview until this is supplied on a later turn.
   */
  approval?: SkillApprovalSeam;
  /** The family-declared context seams: a per-user Google token, and the fetch Google skills use. */
  googleAccessToken?: Partial<Record<"calendar" | "drive", string>>;
  httpFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  today?: string;
  caps?: LoopCaps;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

/** One row per stage that ran, whichever engine produced it. */
export interface TurnStage {
  stage: string;
  status: "ok" | "stopped" | "failed";
  modelCalls: number;
  actions: number;
  ms: number;
  note?: string;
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
  stages: TurnStage[];
  /** What the screen shows: six short rows, and a count for the rest. Already free of secrets. */
  steps?: StepView;
  approval?: StagedLoopResult["approval"];
  reason?: string;
}

/**
 * The connector approval the router already keeps for a write, passed through untouched. Its shape
 * is the family's: the loop only carries it, and never invents or reuses one.
 */
export interface SkillApprovalSeam {
  /** The immutable id of this request. The family compares the envelope against it. */
  requestId: string;
  approvalRequestId: unknown;
  approvalOriginalText: unknown;
  /** The exact operation the envelope is bound to: the user's own message for this turn. */
  userOperation: string;
  /** Burns the approval atomically; true only the first time. The family calls this, not the loop. */
  consume: () => Promise<boolean>;
}

/**
 * The router's own bound approval, built the same way the connector path builds it: the client's
 * envelope must name this exact request id and quote the user's own message, and the approval is
 * consumed atomically before a write. Returns nothing when the envelope does not bind, so a turn
 * with no valid approval carries no approval at all and a write stops at the preview.
 *
 * The loop never inspects this and never treats its presence as authorization: it only allows an
 * `ask` step to be attempted, and the family's own check is what decides.
 */
export function boundConnectorApproval(input: {
  supabase: any;
  userId: string;
  requestId: string;
  requestText: string;
  approvalRequestId: unknown;
  approvalOriginalText: unknown;
}): SkillApprovalSeam | undefined {
  if (
    !isConnectorApprovalBoundToRequest(
      input.approvalRequestId,
      input.approvalOriginalText,
      input.requestId,
      input.requestText,
    )
  ) {
    return undefined;
  }
  return {
    requestId: input.requestId,
    approvalRequestId: input.approvalRequestId,
    approvalOriginalText: input.approvalOriginalText,
    userOperation: input.requestText,
    consume: async () => {
      const { data, error } = await input.supabase.rpc("suly_consume_connector_approval", {
        p_request_id: input.requestId,
        p_user_id: input.userId,
      });
      return !error && data === true;
    },
  };
}

/** The context every skill runs with for this turn, including the seams a family declares. */
export function stagedSkillContext(input: StagedTurnInput): SkillContext {
  const clock = input.now;
  return {
    supabase: input.supabase ?? null,
    userId: input.userId,
    llm: input.llm,
    log: input.log,
    now: clock ? () => new Date(clock()) : undefined,
    // The family-declared seams. The base context type does not name them yet; the families that
    // use them do, and a family that finds one missing refuses in its own words.
    ...({
      approval: input.approval,
      googleAccessToken: input.googleAccessToken,
      httpFetch: input.httpFetch,
    } as Record<string, unknown>),
  };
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
    // Only the two speakers. A system message is the router's own frame, and it was being labelled
    // "المستخدم:" and handed to the head as the person's earlier words: in a brand-new conversation
    // the first 800 characters of the identity prompt arrived as something he had said, under a
    // heading that says "Earlier in this conversation". The frame is not history.
    .filter((message) => message.role === "user" || message.role === "assistant")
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

/** The head's model adapter: one call in, one completion out, metered, and clamped here as well. */
export function headModelFromLlm(
  llm: (options: SkillLlmOptions) => Promise<string>,
  meter: TokenMeter = { inputTokens: 0, outputTokens: 0 },
): HeadModel {
  return async (call) => {
    const answer = await llm({
      messages: call.messages,
      maxTokens: Math.min(call.maxTokens, HEAD_CALL_MAX_TOKENS),
      temperature: call.temperature,
      json: call.json,
    });
    meter.inputTokens += estimateTokens(call.messages.map((message) => message.content).join("\n"));
    meter.outputTokens += estimateTokens(typeof answer === "string" ? answer : "");
    return answer;
  };
}

/**
 * The staged turn: the head runs the five stages, and the loop is the engine inside it. A cap
 * supplied by a caller can only lower the head's ceiling, never raise it, so nothing outside this
 * file can widen a bound.
 */
export async function runStagedTurn(input: StagedTurnInput): Promise<StagedTurnOutcome> {
  const skillContext = stagedSkillContext(input);
  const meter: TokenMeter = { inputTokens: 0, outputTokens: 0 };
  const caps = input.caps ?? {};

  const result = await runHeadTurn({
    request: input.request,
    productChoices: input.productChoices,
    history: input.history,
    today: input.today ?? "",
    skills: createLiveSkillSurface(skillContext),
    skillContext,
    model: headModelFromLlm(input.llm, meter),
    approval: input.approval,
    caps: {
      modelCalls: Math.min(caps.modelCalls ?? HEAD_CAPS.modelCalls, HEAD_CAPS.modelCalls),
      actions: Math.min(caps.actions ?? HEAD_CAPS.actions, HEAD_CAPS.actions),
      wallClockMs: Math.min(caps.wallClockMs ?? HEAD_CAPS.wallClockMs, HEAD_CAPS.wallClockMs),
    },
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
    steps: result.steps,
    approval: result.approval,
    reason: result.reason,
  };
}

/**
 * The same turn without the head: one pass of the loop, for the day the head's shape is the thing
 * that is wrong rather than a stage inside it. Kept runnable and tested, so switching back is one
 * line here and not a rewrite.
 */
export async function runStagedTurnWithLoop(input: StagedTurnInput): Promise<StagedTurnOutcome> {
  const skillContext = stagedSkillContext(input);
  const meter: TokenMeter = { inputTokens: 0, outputTokens: 0 };

  const result = await runStagedLoop({
    request: input.request,
    productChoices: input.productChoices,
    history: input.history,
    today: input.today,
    skills: createLiveSkillSurface(skillContext),
    model: modelFromLlm(input.llm, meter),
    skillContext,
    approval: input.approval,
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
    stages: result.stages as TurnStage[],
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

/** What a settlement actually achieved. A settlement that could not be recorded is not one. */
export interface StagedSettlement {
  /** The hold now carries this turn's real cost. */
  settled: boolean;
  /** The hold was released at zero instead of being left open. */
  reconciled?: boolean;
}

export interface StagedBillingPort {
  /** Chat billing on or off, exactly as the router reads it. */
  enabled: boolean;
  /** Hold credits for this turn. false means this path must not take the turn. */
  reserve(input: { inputTokensUpperBound: number; outputTokensUpperBound: number }): Promise<boolean>;
  /**
   * Settle the hold exactly once. A failed turn settles at zero. The result says whether the hold
   * really carries the turn's cost: a settlement that failed is reported as unsettled, never as a
   * paid turn that looks normal.
   */
  finalize(input: { status: "completed" | "failed"; inputTokens: number; outputTokens: number }): Promise<StagedSettlement>;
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
  const settlement = await billing.finalize({
    status: completed ? "completed" : "failed",
    inputTokens: completed ? outcome.inputTokens : 0,
    outputTokens: completed ? outcome.outputTokens : 0,
  });
  // A hold that could not be settled is not a settled turn. Saying it was is how a turn looks
  // normal while the person's credits are still held.
  return { ran: true, outcome, settled: settlement?.settled === true };
}
