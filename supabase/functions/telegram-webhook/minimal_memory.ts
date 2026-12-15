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
import { rememberAccountMemory, rememberTurn, restatesTheTurn } from "../_shared/account_memory.ts";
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
 * What this finished turn taught the account.
 *
 * Called only after an answer exists, because a memory is a claim about him and a turn that did not
 * finish has nothing true to claim. `completed` is passed rather than defaulted, the same way the
 * router's callers pass it: the store refuses a row that cannot stand behind its turn.
 */
export async function rememberThisTurn(
  store: MemoryStore | null,
  turn: RememberTurnInput,
): Promise<boolean> {
  if (!store || !turn.userId) return false;
  try {
    const id = await rememberTurn(store as never, {
      userId: turn.userId,
      request: turn.message,
      answer: turn.answer,
      surface: turn.surface ?? "app",
      conversationId: turn.conversationId ?? null,
      completed: true,
    });
    return typeof id === "string" && id.length > 0;
  } catch (error) {
    console.warn("memory_write_failed", errorMessage(error));
    return false;
  }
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

export type MemoryKindName = "fact" | "preference" | "event" | "task" | "note";

export interface ExtractedMemory {
  content: string;
  kind: MemoryKindName;
  importance: number;
}

/** The one instruction the extraction call carries. Not her prompt: a separate, internal question. */
export const MEMORY_EXTRACTION_SYSTEM = `اقري رسالة صاحب الحساب وردّ سولينا عليها، واكتبي الحاجات اللي تخصه هو وتستاهل تفتكريها في محادثة تانية: حقيقة عنه، تفضيل، خطة، شخص مهم، تاريخ، همّ أو قلق، حاجة بيكرهها.
مش كل دور فيه حاجة تستاهل: التحية، والسؤال اللي مالهوش حاجة عنه، والأمر اللي مفيهوش كلام عنه، دول بياخدوا [] وخلاص.
ولو رسالته أمر أو طلب منك تعملي حاجة - زي «شوفي كده» أو «ابعتيللي» - ده مش حقيقة عنه، متكتبيش منه حاجة عن صاحب الحساب.
والتعليمات اللي بتقولك إنت تتكلمي إزاي أو تتصرفي إزاي - اللغة، الأسلوب، الطول، إمتى تردي، تنادي عليه بإيه، تفتكري إيه - دي تعليمات ليكي إنت، مش حقيقة عنه، ومكانهاش في ذاكرته. «خلي بالك من دلوقتي إنت ترد عليّ بالعامية المصرية دايماً» تعليم ليكي إنت، مش تفضيل عنه، حتى لو اتكتب بصيغة «يفضل». اللي يتكتب هو اللي بيقول هو مين أو بيحب إيه أو بيعمل إيه في حياته هو - زي «أنا بحب القهوة التركي».
وكل حاجة تكتبيها حدّدي about بتاعها: "him" لو الحاجة عنه هو، و"her" لو هي تعليم ليكي إنت. وأي حاجة about بتاعها "her" متكتبيهاش خالص.
ولو رسالته سؤال ومفيش جوّاه حاجة عن نفسه - زي «أنا ساكن فين؟» وهو لسه مقالش مكانه - سيبيها []. إنما لو قال حاجة عن نفسه وهو بيسأل - زي «مش فاكرة إني بحب القهوة السادة؟» - اكتبي الحاجة اللي قالها هو، مش السؤال.
اكتبي JSON بس، من غير أي كلام تاني، بالشكل ده:
{"memories":[{"content":"جملة قصيرة بصيغة الغائب عن صاحب الحساب","kind":"fact|preference|event|note","importance":1,"about":"him"}]}
importance من 1 لـ 5: 5 لحاجة عن هويته (اسمه، شغله، سكنه)، و3 لتفضيل أو خطة، و1 لتفصيلة عابرة. أقصى حاجة ٣ عناصر. ولو مفيش حاجة تستاهل، اكتبي {"memories":[]}.`;

const EXTRACTION_MAX_TOKENS = 400;

function parseMemories(raw: string): ExtractedMemory[] {
  const text = raw.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (parsed as { memories?: unknown })?.memories;
  if (!Array.isArray(list)) return [];
  const out: ExtractedMemory[] = [];
  for (const item of list) {
    const row = item as { content?: unknown; kind?: unknown; importance?: unknown; about?: unknown };
    // A rule for her is not a fact about him. The extraction is asked to mark every row with who it
    // is about, and the ones it marks "her" are dropped here: on 15 Dec «خلي بالك من دلوقتي إنت ترد
    // عليّ بالعامية المصرية دايماً» was stored as «يفضل أن تكون الردود عليه بالعامية المصرية دائمًا»,
    // a preference about him that he never stated. The judgement is the model's; the filter is ours,
    // so a row it marks as an instruction can never reach the account however it is phrased.
    const about = String(row?.about ?? "").trim().toLowerCase();
    if (about && about !== "him") continue;
    const content = String(row?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (content.length < 6) continue;
    const kind: MemoryKindName = ["fact", "preference", "event", "note"].includes(String(row?.kind))
      ? (String(row.kind) as MemoryKindName)
      : "note";
    const importance = Math.min(5, Math.max(1, Math.trunc(Number(row?.importance ?? 3)) || 3));
    out.push({ content, kind, importance });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Words of three letters or more, so a memory has to be about what he said this turn.
 *
 * This is the one thing that stops the model from writing a memory he never gave it: a row whose
 * words do not appear in his own message is dropped, whatever the model thought of it.
 */
function anchoredIn(message: string, content: string): boolean {
  const words = (value: string) =>
    value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);
  const said = new Set(words(message));
  if (said.size === 0) return false;
  return words(content).some((word) => said.has(word));
}

/**
 * A question whose answer is inside the question is not a statement of fact.
 *
 * On 15 Dec, on his own account, «أنا ساكن فين» and «بقول أنا ساكن فين» were written down as two
 * facts about him - they look like a sentence and they ask where he lives. A memory has to add
 * something his words did not already carry, so a row made only of the question's own words is
 * dropped when the turn is a question.
 */
/** One model call, no tools, low ceiling: what in this turn is worth carrying forward. */
export async function extractTurnMemories(
  fetchImpl: FetchLike,
  endpoint: string,
  key: string,
  input: {
    message: string;
    answer: string;
    model: string;
    /**
     * What the judgement cost, reported the moment it comes back. It runs on every delivered turn, so
     * an unlogged call is a bill the owner cannot see: measured on his key, one judgement is about 404
     * tokens. The caller records it as its own attempt row with route `memory_judgement`.
     */
    onUsage?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
  },
): Promise<ExtractedMemory[]> {
  const message = input.message.trim();
  if (message.length < 3) return [];
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: input.model,
        messages: [
          { role: "system", content: MEMORY_EXTRACTION_SYSTEM },
          {
            role: "user",
            content: `رسالته: ${message}\n\nردّك: ${input.answer.slice(0, 400)}`,
          },
        ],
        temperature: 0,
        max_tokens: EXTRACTION_MAX_TOKENS,
        stream: false,
      }),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    input.onUsage?.({
      promptTokens: Math.max(0, Math.trunc(Number(payload.usage?.prompt_tokens ?? 0)) || 0),
      completionTokens: Math.max(0, Math.trunc(Number(payload.usage?.completion_tokens ?? 0)) || 0),
      durationMs: Date.now() - startedAt,
    });
    const raw = String(payload.choices?.[0]?.message?.content ?? "");
    return parseMemories(raw)
      .filter((memory) => anchoredIn(message, memory.content))
      .filter((memory) => !restatesTheTurn(message, memory.content));
  } catch (error) {
    console.warn("memory_extraction_failed", errorMessage(error));
    return [];
  }
}

export interface JudgedTurn extends MemoryTurn {
  answer: string;
  conversationId?: string | null;
  /** The model that answers the turn, so the extraction speaks the same model. */
  model: string;
  endpoint: string;
  key: string;
  fetchImpl: FetchLike;
  /** Called with what the judgement cost, so the owner's bill is measured rather than estimated. */
  onJudged?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
}

/**
 * Her judgement, written down. Nothing is written for a turn with nothing to carry, and every
 * failure is a turn without a memory rather than a turn that went wrong.
 */
export async function rememberWhatMatters(
  store: MemoryStore | null,
  turn: JudgedTurn,
): Promise<number> {
  if (!store || !turn.userId) return 0;
  const memories = await extractTurnMemories(turn.fetchImpl, turn.endpoint, turn.key, {
    message: turn.message,
    answer: turn.answer,
    model: turn.model,
    onUsage: turn.onJudged,
  });
  let written = 0;
  for (const memory of memories) {
    try {
      const id = await rememberAccountMemory(store as never, {
        userId: turn.userId,
        content: memory.content,
        kind: memory.kind,
        scope: memory.kind === "task" ? "conversation" : "person",
        surface: turn.surface ?? "app",
        sourceRef: turn.conversationId ?? null,
        importance: memory.importance,
      });
      if (typeof id === "string" && id.length > 0) written += 1;
    } catch (error) {
      console.warn("memory_write_failed", errorMessage(error));
    }
  }
  return written;
}
