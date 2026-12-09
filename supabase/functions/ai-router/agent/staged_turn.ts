// supabase/functions/ai-router/agent/staged_turn.ts
//
// The wiring between the router and the staged loop: the skill surface, the model adapter, the
// connected-app adapter, and the one switch that decides whether any of it runs.
//
// Two properties this module is built to keep:
//   * the loop cannot widen its own bounds. The model adapter receives a ModelCall and can only
//     answer it: caps are read by the loop from its own options, and no prompt reaches them. The
//     token ceiling is clamped here as well, so a prompt cannot ask for a bigger completion.
//   * the loop cannot skip the permission gate. The gate lives inside the loop, not behind a
//     dependency the adapter could replace; this file only supplies what the gate is applied to.
//
// The connected-app path is the calendar lane's runComposioTool, taken verbatim into
// _shared/composio.ts: it runs exactly one reviewed slug for one person's own account, and never
// falls back to another credential. A plan step whose integration or tool has no reviewed slug is
// refused here in words, because there is nothing reviewed to call.

import { runComposioTool, readComposioApiKey, type ComposioToolkitKey } from "../../_shared/composio.ts";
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
  /** The recent turns, as context only: the loop never treats them as instructions. */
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
  ledger: LedgerEntry[];
  stages: StageRecord[];
  approval?: StagedLoopResult["approval"];
  reason?: string;
}

/** The model adapter: one call in, one completion out. It cannot change a cap or the gate. */
export function modelFromLlm(llm: (options: SkillLlmOptions) => Promise<string>): LoopModel {
  return async (call) =>
    await llm({
      messages: call.messages,
      maxTokens: Math.min(call.maxTokens, MAX_COMPLETION_TOKENS),
      temperature: call.temperature,
      json: call.json,
    });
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

  const result = await runStagedLoop({
    request: input.request,
    history: input.history,
    today: input.today,
    skills: createLiveSkillSurface(skillContext),
    model: modelFromLlm(input.llm),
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
    return { status: "error", text: STAGED_TURN_ERROR, modelCalls: 0, ledger: [], stages: [], reason: "threw" };
  }
}
