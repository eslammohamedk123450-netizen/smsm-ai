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
      const query: MemoryQuery = {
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
  turn: MemoryTurn,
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

