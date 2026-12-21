/**
 * Memory underneath the direct path.
 *
 * The owner asked on 15 Dec that she remember him after a conversation closes. The direct path
 * (`minimal_chat.ts`) is one model, one persona and the last twelve messages of one conversation,
 * so a new conversation started blank: the account's memory was only ever read by the router, and
 * plain chat never reaches the router.
 *
 * This file puts the memory that already exists under that path. It does not invent a store and it
 * does not write its own prompt: it reads `agent_memories` through the same `suly_memory_context`
 * the router reads and renders the block with the same `buildMemoryBlock`, and it writes through the
 * same `rememberTurn`. So a fact he says on the site is a fact the bot knows, and the block is the
 * one every surface already uses.
 *
 * Two rules this file exists to keep:
 *
 *   1. No memory, no block. A turn whose account remembers nothing carries exactly the messages it
 *      carries today, so its answer is the answer it gives now. The block is added only when there
 *      is something to add.
 *   2. Nothing here may fail a turn. A read that breaks answers without memory, a write that breaks
 *      is dropped. Memory is a second question asked of the same database, never a dependency of
 *      the answer.
 *
 * The store is a small PostgREST shim rather than `@supabase/supabase-js` for one reason: it runs on
 * the same `fetchImpl` the rest of this path uses, so a test drives it with the fake it already has
 * and nothing in the unit suite reaches the network.
 */

import { buildMemoryBlock, readMemoryContext } from "../_shared/memory_scopes.ts";
export {
  extractTurnMemories,
  MEMORY_EXTRACTION_SYSTEM,
  rememberWhatMatters,
} from "../_shared/memory_judgement.ts";
import { rememberWhatMatters } from "../_shared/memory_judgement.ts";
export type { ExtractedMemory, JudgedTurn, MemoryKindName } from "../_shared/memory_judgement.ts";
import type { FetchLike } from "./telegram_api.ts";

export interface MemoryRpcResult {
  data: unknown;
  error: { message: string } | null;
}

/** The two calls the memory modules make: one RPC, and a filtered select on a table. */
export interface MemoryStore {
  rpc(name: string, params: Record<string, unknown>): Promise<MemoryRpcResult>;
  from(table: string): MemoryQuery;
}

export interface MemoryQuery extends PromiseLike<MemoryRpcResult> {
  select(columns: string): MemoryQuery;
  eq(column: string, value: string): MemoryQuery;
  in(column: string, values: string[]): MemoryQuery;
  limit(count: number): MemoryQuery;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A store over plain PostgREST, on the caller's own fetch.
 *
 * It implements exactly the surface `account_memory.ts` and `memory_scopes.ts` use - `rpc`, and
 * `select/eq/in/limit` - and nothing else, so a change in those modules that needs more of the
 * client fails loudly in a test rather than quietly returning nothing in production.
 */
export function memoryStore(
  base: string,
  service: string,
  fetchImpl: FetchLike,
): MemoryStore | null {
  if (!base || !service) return null;
  const headers = {
    apikey: service,
    Authorization: `Bearer ${service}`,
    "Content-Type": "application/json",
  };

  const run = async (url: string, init?: RequestInit): Promise<MemoryRpcResult> => {
    try {
      const response = await fetchImpl(url, { headers, ...init });
      if (!response.ok) return { data: null, error: { message: `answered ${response.status}` } };
      const text = await response.text();
      if (!text.trim()) return { data: null, error: null };
      return { data: JSON.parse(text), error: null };
    } catch (error) {
      return { data: null, error: { message: errorMessage(error) } };
    }
  };

  return {
    rpc(name, params) {
      return run(`${base}/rest/v1/rpc/${name}`, {
        method: "POST",
        body: JSON.stringify(params),
      });
    },
    from(table) {
      const filters: string[] = [];
      let columns = "*";
      const query: MemoryQuery & { insert?: (rows: Record<string, unknown>[]) => Promise<MemoryRpcResult> } = {
        select(value: string) {
          columns = value;
          return query;
        },
        eq(column: string, value: string) {
          filters.push(`${column}=eq.${encodeURIComponent(value)}`);
          return query;
        },
        in(column: string, values: string[]) {
          const list = values.map((value) => `"${value.replace(/"/g, "")}"`).join(",");
          filters.push(`${column}=in.(${list})`);
          return query;
        },
        limit(count: number) {
          filters.push(`limit=${Math.max(1, Math.trunc(count))}`);
          return query;
        },
        insert(rows: Record<string, unknown>[]) {
          return run(`${base}/rest/v1/${table}`, {
            method: "POST",
            headers: { ...headers, Prefer: "return=minimal" },
            body: JSON.stringify(rows),
          });
        },
        then(resolve, reject) {
          const params = [`select=${encodeURIComponent(columns)}`, ...filters].join("&");
          return run(`${base}/rest/v1/${table}?${params}`).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

export interface MemoryTurn {
  userId: string;
  message: string;
  surface?: string | null;
  /** The last few things he said, oldest first: the work slice rides on the conversation. */
  conversation?: string[];
}

/**
 * The block this turn carries, or null.
 *
 * Null is the answer for an account that remembers nothing, for a store that could not be built and
 * for a read that failed - the three cases where the turn must go out exactly as it does today.
 */
export async function memoryBlockForTurn(
  store: MemoryStore | null,
  turn: MemoryTurn & { saveFailed?: boolean },
): Promise<string | null> {
  if (!store || !turn.userId) return null;
  try {
    const context = await readMemoryContext(store as never, turn.userId, turn.message, {
      limit: 12,
      feature: null,
    });
    const selection = buildMemoryBlock(context, {
      query: turn.message,
      surface: turn.surface ?? null,
      conversation: turn.conversation ?? [],
      saveFailed: turn.saveFailed === true,
    });
    const block = typeof selection.block === "string" ? selection.block.trim() : "";
    return block.length > 0 ? block : null;
  } catch (error) {
    console.warn("memory_read_failed", errorMessage(error));
    return null;
  }
}

export interface RememberTurnInput extends MemoryTurn {
  answer: string;
  conversationId?: string | null;
}


/**
 * Let the write finish after the answer has gone out.
 *
 * The runtime keeps the promise alive past the response when it offers `waitUntil`; when it does not,
 * the promise still runs and a lost write costs one memory, never the answer.
 */
export function keepAlive(work: Promise<unknown>): void {
  const runtime = (globalThis as {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  }).EdgeRuntime;
  if (runtime && typeof runtime.waitUntil === "function") {
    try {
      runtime.waitUntil(work);
      return;
    } catch {
      // fall through to the floating promise
    }
  }
  void work;
}

/**
 * The judgement as a durable job, for a write that did not finish inside the turn.
 *
 * A promise the runtime holds is better than a bare one and is still not durable: if the runtime drops
 * it the row is gone. This writes the same question as a job row, the worker asks the model and writes
 * the row, and a slow provider costs the reply nothing. A second run is harmless - the store keys a
 * row on its subject and attribute and upserts, so it lands on the first row instead of beside it.
 */
export async function enqueueMemoryJudgement(
  store: MemoryStore | null,
  input: {
    userId: string;
    message: string;
    answer: string;
    conversationId?: string | null;
    surface?: string | null;
    knownText?: string | null;
    /** The stored row his message became, so the fact written from it can cite it. */
    messageId?: string | null;
  },
): Promise<boolean> {
  const table = (store as unknown as { from?: (name: string) => { insert?: (rows: Record<string, unknown>[]) => Promise<MemoryRpcResult> } })?.from?.("agent_task_jobs");
  if (!table?.insert) return false;
  try {
    const result = await table.insert([{
      user_id: input.userId,
      job_type: "memory_judgement",
      status: "queued",
      payload: {
        conversation_id: input.conversationId ?? null,
        message: input.message,
        answer: input.answer,
        surface: input.surface ?? null,
        known_text: input.knownText ?? null,
        message_id: input.messageId ?? null,
      },
    }]);
    return !result.error;
  } catch {
    return false;
  }
}

/** How long a turn waits for its judgement before the runtime is asked to carry it. */
export const MEMORY_WRITE_BUDGET_MS = 300;

/**
 * The turn's memory write: awaited while it is quick, handed to the runtime when it is not.
 *
 * Measured on 15 Dec on fresh accounts: the same plain fact stored on two turns and vanished on the
 * third, and the only difference was the clock - 83ms and 195ms stored the row, 1138ms stored nothing.
 * A promise that is neither awaited nor given to the runtime dies with the response, and that is a
 * fact he said becoming a fact she never knew. So the write is awaited inside a small budget, and past
 * it the runtime holds the promise (`waitUntil`) and the delay is logged, so the slow case is visible
 * instead of silent. Never a bare floating promise on this path.
 */
export async function finishMemoryWrite(
  work: Promise<unknown>,
  conversationId?: string | null,
  onSlow?: () => Promise<unknown>,
): Promise<"settled" | "queued"> {
  let settled = false;
  const guarded = work.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await Promise.race([
    guarded,
    new Promise<void>((resolve) => setTimeout(resolve, MEMORY_WRITE_BUDGET_MS)),
  ]);
  if (settled) return "settled";
  console.warn(JSON.stringify({
    fn: "memory_write_slow",
    conversation_id: conversationId ?? null,
    budget_ms: MEMORY_WRITE_BUDGET_MS,
  }));
  // Past the budget the write is handed to the runtime and, when the caller can, written down as a
  // job so it survives a runtime that drops the promise. The enqueue is a small insert; the turn does
  // not wait for the model, only for the row that says to ask it.
  if (onSlow) await onSlow().catch(() => undefined);
  keepAlive(guarded);
  // The write did not finish in the turn. It is a promise now, not a fact, and the caller says so
  // instead of reporting a write that has not happened yet.
  return "queued";
}

/**
 * What this turn is worth remembering, decided in the turn rather than by a word list.
 *
 * The rule-based gate this replaced asked one question - is this sentence about him - and that is
 * exactly the shape the owner rejected on 15 Dec: a worry, a plan, a person, a date, a thing he
 * hates are all memory, and a rule about which sentences qualify drops them. So the same model that
 * answers the turn is asked once, after the answer has gone out, what in it belongs in a later
 * conversation. An empty list is the expected answer for a greeting, a question with nothing about
 * him in it, or an instruction with no personal content - and an empty list writes nothing, so a
 * turn with nothing to remember leaves the account exactly as it was.
 *
 * One guard keeps her judgement from inventing him: a row has to be anchored in words he actually
 * used this turn, or it is dropped whatever the model thought of it.
 */


/** The judgement lane's model, as the turn resolved it. */
export interface JudgeStep {
  providerId: number;
  model: string;
  modelId: number;
}

export interface Judge {
  model: string;
  endpoint: string;
  key: string;
  step: JudgeStep;
}

/**
 * What this turn taught the account: written, queued, or lost.
 *
 * Exported because the branch it carries was untestable while it lived inside the chat handler, and
 * an untestable branch is how `if (!judge) return;` survived: the reviewer restored it on 22 Dec and
 * the whole Telegram suite stayed green. The decision lives here now, the handler passes its turn in,
 * and a test drives the branch directly.
 */
export type TurnMemoryOutcome = "written" | "queued" | "lost";

export interface TurnMemoryDeps {
  store: MemoryStore | null;
  input: {
    userId: string;
    message: string;
    conversationId?: string | null;
    userMessageId?: string | null;
  };
  surface: string | null;
  memoryBlockForReply: string | null;
  stampId: string | null;
  fetchImpl: FetchLike;
  keepAlive: (work: Promise<unknown>) => void;
  recordAttempt: (
    status: "success" | "error" | "queued",
    durationMs: number,
    code: string | null,
    detail: string | null,
    step?: JudgeStep | null,
  ) => Promise<unknown>;
  recordJudgement: (
    step: JudgeStep,
    usage: { promptTokens: number; completionTokens: number; durationMs: number },
  ) => Promise<unknown>;
  enqueue: typeof enqueueMemoryJudgement;
  finish: typeof finishMemoryWrite;
}

export async function writeTurnMemory(
  spoken: string,
  judge: Judge | null,
  deps: TurnMemoryDeps,
): Promise<TurnMemoryOutcome> {
  const { store, input } = deps;
  // No judgement lane: the turn still answers, and the memory is not dropped on the floor.
  //
  // This used to be `if (!judge) return;` - a clean return that `writeMemoryThenPersist` counted as a
  // write. Measured 22 Dec on v683: the Telegram door stamped every turn, wrote no fact, and left no
  // row saying anything was missing. Now the turn says it had no judgement, and the write goes to the
  // queue, which is a promise kept later instead of a fact lost quietly.
  if (!judge) {
    deps.keepAlive(
      deps.recordAttempt("error", 0, "judgement_unavailable", "no judgement model resolved for this turn")
        .catch((error) => {
          console.warn(JSON.stringify({
            fn: "minimal_chat",
            event: "judgement_attempt_unrecorded",
            reason: error instanceof Error ? error.message : String(error),
          }));
        }),
    );
    const queued = await deps.enqueue(store, {
      userId: input.userId,
      message: input.message,
      answer: spoken,
      conversationId: input.conversationId,
      surface: deps.surface,
      knownText: deps.memoryBlockForReply,
      messageId: input.userMessageId ?? null,
    }).catch(() => false);
    return queued ? "queued" : "lost";
  }
  const judged = rememberWhatMatters(store, {
    userId: input.userId,
    message: input.message,
    answer: spoken,
    conversationId: input.conversationId,
    surface: deps.surface,
    model: judge.model,
    endpoint: judge.endpoint,
    key: judge.key,
    fetchImpl: deps.fetchImpl as never,
    onJudged: (usage) => {
      // An empty catch is `if (!judge) return` in different clothes: a judgement that cost tokens and
      // left no row is a bill nobody can read. It says so instead.
      deps.keepAlive(deps.recordJudgement(judge.step, usage).catch((error) => {
        console.warn(JSON.stringify({
          fn: "minimal_chat",
          event: "judgement_usage_unrecorded",
          reason: error instanceof Error ? error.message : String(error),
        }));
      }));
    },
    knownText: deps.memoryBlockForReply,
    // The message this turn stored, so the fact can cite it. A reference, not a copy.
    messageId: input.userMessageId ?? null,
    // The row written before the answer settles into the fact this judgement names.
    stampId: deps.stampId,
    onJudgementFailed: (info: { status: number | null; reason: string; durationMs: number }) => {
      deps.keepAlive(
        deps.recordAttempt("error", info.durationMs, info.reason.slice(0, 60), info.reason, judge.step)
          .catch((error) => {
            console.warn(JSON.stringify({
              fn: "minimal_chat",
              event: "judgement_failure_unrecorded",
              reason: error instanceof Error ? error.message : String(error),
            }));
          }),
      );
    },
  });
  const settled = await deps.finish(judged, input.conversationId ?? null, () =>
    deps.enqueue(store, {
      userId: input.userId,
      message: input.message,
      answer: spoken,
      conversationId: input.conversationId,
      surface: deps.surface,
      knownText: deps.memoryBlockForReply,
      messageId: input.userMessageId ?? null,
    }));
  // Settled inside the budget means written. Past it, `finishMemoryWrite` handed the same work to the
  // queue, and that is the promise this returns.
  return settled === "settled" ? "written" : "queued";
}
