// supabase/functions/_shared/direct_loop_tools.ts
//
// The three tools the loop may use, and nothing else.
//
// Three, because they are the three the migration already moved to this path, they are the three a
// real multi-step task needs, and each one is a read or a write to his own account: no message, no
// money, no account change. That is a rule of the surface, not a coincidence - `assertNoCommittingTool`
// in direct_loop.ts refuses a name that looks like a send, a spend or a delete, so adding one without
// the approval path is a failing test.
//
// Every tool answers with data or with one sentence. None of them throws: a tool that cannot reach
// the database is a failed step she reads, not the end of his turn.

import { readDocumentParts, newestDocumentForConversation } from "./document_store.ts";
import { rememberAccountMemory } from "./account_memory.ts";
import { readTavilyApiKey, runWebSearch } from "./tavily.ts";
import { assertNoCommittingTool, type LoopTool, type LoopToolContext, type LoopToolResult } from "./direct_loop.ts";

/** The document's text travels to the model, so it is bounded here rather than by the model's window. */
const DOCUMENT_TEXT_LIMIT = 6000;
const SEARCH_RESULTS_LIMIT = 5;

export interface ToolSurfaceDeps {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  /** The chain's own client for tables; injected so the tools and the door share one. */
  client: any;
  /** The account's search key, resolved once per turn and only when a search is asked for. */
  searchKey?: () => Promise<string | null>;
}

function serviceHeaders(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

/** Normalised text for the rule that a tool's words are not his words. */
function normalised(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[إأآٱ]/gu, "ا")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether a fact is really the tool's words coming back.
 *
 * The loop can save something to his memory, and the one thing it must never save is what a page or
 * a document said, restated as if he had said it. A 20-character run of the fact appearing inside a
 * tool result is enough to refuse it: that is a copy, not a conclusion.
 */
export function factComesFromTool(fact: string, toolTexts: string[]): boolean {
  const said = normalised(fact);
  if (said.length < 20) return false;
  for (const text of toolTexts) {
    const corpus = normalised(text);
    if (!corpus) continue;
    // A copy is verbatim, and a conclusion is not. Measured on 15 Dec: a coverage rule refused
    // «هو متابع أخبار الذكاء الاصطناعي في مصر» because the topic phrase fills most of it, and that
    // fact is his, not the page's. So the test is one contiguous run: forty characters or more of
    // the fact appearing in the tool's text is a copy, and anything shorter is a phrase they share.
    for (let index = 0; index + 40 <= said.length; index += 1) {
      if (corpus.includes(said.slice(index, index + 40))) return true;
    }
  }
  return false;
}

export function directLoopTools(deps: ToolSurfaceDeps): LoopTool[] {
  const document: LoopTool = {
    name: "document.read",
    line: "بتقرا الملف اللي هو بعته في المحادثة دي (لو في ملف). مفيش arguments.",
    kind: "read",
    args: [],
    async run(_args, ctx: LoopToolContext): Promise<LoopToolResult> {
      if (!ctx.conversationId) return { ok: false, code: "no_conversation", sentence: "مفيش محادثة أعرف منها الملف" };
      const newest = await newestDocumentForConversation(deps.client, {
        userId: ctx.userId,
        conversationId: ctx.conversationId,
      });
      if (!newest) return { ok: false, code: "no_document", sentence: "مفيش ملف في المحادثة دي" };
      const parts = await readDocumentParts(deps.client, { userId: ctx.userId, documentId: newest.id });
      const text = parts.map((part) => part.text).join("\n").trim();
      if (!text) return { ok: false, code: "no_text", sentence: `الملف «${newest.name}» مفيش فيه نص مقروء` };
      return {
        ok: true,
        data: { name: newest.name, chars: text.length, text: text.slice(0, DOCUMENT_TEXT_LIMIT) },
      };
    },
  };

  const search: LoopTool = {
    name: "web.search",
    line: "بتدور في النت. arguments: query (مطلوب)، time_range اختياري (day أو week أو month).",
    kind: "read",
    args: ["query"],
    async run(args): Promise<LoopToolResult> {
      const query = String(args.query ?? "").trim();
      if (!query) return { ok: false, code: "empty_query", sentence: "مفيش كلمة أدور بيها" };
      const range = typeof args.time_range === "string" ? args.time_range : null;
      let key: string | null = null;
      try {
        key = deps.searchKey ? await deps.searchKey() : null;
      } catch {
        key = null;
      }
      if (!key) return { ok: false, code: "no_search_key", sentence: "مفيش مفتاح بحث متاح دلوقتي" };
      try {
        // The same search the rest of the app runs, with this turn's fetch so a test never needs the
        // network and a failure is a failed step rather than a real request.
        const result = await runWebSearch(key, query, range, {}, {}, deps.fetchImpl);
        const results = (result.results ?? []).slice(0, SEARCH_RESULTS_LIMIT).map((row) => ({
          title: String(row.title ?? ""),
          url: String(row.url ?? ""),
          excerpt: String(row.content ?? "").slice(0, 500),
          published: row.published_date ? String(row.published_date) : null,
        }));
        if (results.length === 0) {
          return { ok: false, code: "no_results", sentence: `مالقيتش حاجة عن «${query}»` };
        }
        return { ok: true, data: { query, answer: result.answer ?? null, results } };
      } catch {
        return { ok: false, code: "search_failed", sentence: "البحث ماردّش" };
      }
    },
  };

  const memory: LoopTool = {
    name: "memory.save",
    line: "بتحفظ حاجة في ذاكرة حسابه. arguments: fact (مطلوب) - جملة واحدة عن اللي هو قاله، مش كلام من أداة.",
    kind: "write-own",
    args: ["fact"],
    async run(args, ctx: LoopToolContext): Promise<LoopToolResult> {
      const fact = String(args.fact ?? "").trim();
      if (!fact) return { ok: false, code: "empty_fact", sentence: "مفيش حاجة أحفظها" };
      if (fact.length > 400) return { ok: false, code: "too_long", sentence: "الجملة طويلة أكتر من اللازم" };
      if (factComesFromTool(fact, ctx.toolTexts)) {
        // The one write the loop can make, and the one it must refuse: a tool's words are not his.
        return { ok: false, code: "tool_content", sentence: "ده كلام من أداة، مش كلام منه، فمش هحفظه" };
      }
      try {
        const id = await rememberAccountMemory(deps.client, {
          userId: ctx.userId,
          content: fact,
          kind: "note",
          scope: "person",
          surface: ctx.surface ?? null,
          sourceRef: "direct-loop",
        });
        // A row before returning: the writer's own catch can swallow the cause, so the step row
        // carries what this side knows rather than an empty failure.
        if (!id) {
          return { ok: false, code: "not_saved", detail: "suly_memory_write returned no row", sentence: "الحفظ ماردّش" };
        }
        return { ok: true, data: { saved: true, fact } };
      } catch {
        return { ok: false, code: "save_failed", sentence: "الحفظ ماردّش" };
      }
    },
  };

  const tools = [document, search, memory];
  // The rule, enforced where the surface is built rather than in a review: a tool that could send a
  // message, spend money or change an account is refused by name, and a kind outside the two the loop
  // allows is refused outright. Adding one without the approval path is a failing test.
  assertNoCommittingTool(tools);
  return tools;
}

/** The search key, resolved through the same RPC the rest of the app uses. */
export function searchKeyResolver(
  deps: { supabaseUrl: string; serviceRoleKey: string; fetchImpl: (url: string, init?: RequestInit) => Promise<Response> },
): () => Promise<string | null> {
  return async () => {
    const rpc = {
      rpc: async (name: string) => {
        const response = await deps.fetchImpl(`${deps.supabaseUrl}/rest/v1/rpc/${name}`, {
          method: "POST",
          headers: serviceHeaders(deps.serviceRoleKey),
          body: JSON.stringify({}),
        });
        if (!response.ok) return { data: null, error: { message: String(response.status) } };
        return { data: await response.json().catch(() => null), error: null };
      },
    };
    return await readTavilyApiKey(rpc as unknown as { rpc: Function });
  };
}
