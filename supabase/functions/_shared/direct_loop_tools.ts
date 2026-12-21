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
import { searchTimeRange } from "./search_range.ts";
import { SEARCH_TIME_RANGES } from "./tavily.ts";
import { rememberAccountMemoryResult } from "./account_memory.ts";
import { readTavilyApiKey, runWebSearch, windowDaysForRange } from "./tavily.ts";
import { labelledSearchBlock } from "./source_quality.ts";
import { assertNoCommittingTool, type LoopTool, type LoopToolContext, type LoopToolResult } from "./direct_loop.ts";

/** The document's text travels to the model, so it is bounded here rather than by the model's window. */
const DOCUMENT_TEXT_LIMIT = 6000;
/** A reminder is a one-off task; a month out is the edge of what "فكريني" means and a typo's guard. */
const REMINDER_MAX_MINUTES = 60 * 24 * 30;
/** The account's clock. The tasks table defaults to it and every door reads the same one. */
const TASK_TIMEZONE = "Africa/Cairo";

/** The time a person reads, in the account's timezone, with Latin digits so it cannot be misread. */
function localTime(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
      timeZone: TASK_TIMEZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(when);
  } catch {
    return iso;
  }
}
const SEARCH_RESULTS_LIMIT = 5;

/**
 * The tool result the model receives, in the order it has to arrive in.
 *
 * The loop hands this JSON over through a 6000-character slice, and the provider's own summary can be
 * 5000 characters by itself. Measured on v446: with the block last, a gold and a dollar search cut it
 * away entirely and the model, told every number needs its link, wrote empty brackets - «حسب الأسبوع ()»,
 * «حسب موقع Pricetoday ()». So the block and the rows go first and the summary goes last and short. It is
 * exported so a test can hold that order: a test that builds its own object would pass while the tool
 * reverted.
 */
export function searchToolData(input: {
  query: string;
  answer: string | null;
  results: Array<{ title: string; url: string; excerpt: string; published: string | null }>;
  block: string;
  newest: string;
}): Record<string, unknown> {
  return {
    sources: input.block,
    newest_date: input.newest,
    query: input.query,
    results: input.results,
    answer: typeof input.answer === "string" ? input.answer.slice(0, 1200) : null,
  };
}

export interface ToolSurfaceDeps {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  /** The chain's own client for tables; injected so the tools and the door share one. */
  client: any;
  /** The account's search key, resolved once per turn and only when a search is asked for. */
  searchKey?: () => Promise<string | null>;
  /**
   * Whether this turn asks the price of something. The search rule needs it: a price question runs with
   * no time window, because a one-week filter removes exactly the pages that carry the number.
   */
  priceQuestion?: boolean;
  /**
   * The account's own date, so "today" means his today and not the server's. Optional: a caller without
   * it behaves exactly as before, and the date sentence is simply never owed.
   */
  today?: string;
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

import { taskRequestKey } from "./task_request_key.ts";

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
    line: "بتدور في النت. arguments: query (مطلوب)؛ topic اختياري (news لو السؤال عن أخبار أو حاجة حصلت النهاردة، general لغيره)؛ time_range اختياري (day أو week أو month) — وهو اللي بيخلي البحث يجيب حاجة بتاريخ النهاردة.",
    kind: "read",
    args: ["query"],
    async run(args): Promise<LoopToolResult> {
      const query = String(args.query ?? "").trim();
      if (!query) return { ok: false, code: "empty_query", sentence: "مفيش كلمة أدور بيها" };
      // The same rule as the planner path, from one place: a price question runs with no window.
      // Measured 21 Dec - the fix landed in index.ts only, and the direct loop went on sending the
      // week the model asked for, which is the shape that returned instagram and foreign shops.
      const askedRange = typeof args.time_range === "string" ? args.time_range : null;
      const range = searchTimeRange(askedRange, {
        priceQuestion: deps.priceQuestion === true,
        allowed: SEARCH_TIME_RANGES,
      });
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
        // Which lane and which window are the model's own arguments, not a guess this file makes about
        // his sentence. Measured 16 Dec: «آخر أخبار الذكاء الاصطناعي في مصر النهاردة» was answered from an
        // events notice with no visible date, because the general index answers a today question with
        // pages that carry no date at all and an undated page cannot be checked against today. The news
        // lane and the day window exist on the provider already; what was missing was a way for the model
        // to ask for them here.
        const news = args.topic === "news";
        const result = await runWebSearch(key, query, range, { news, windowDays: windowDaysForRange(range) }, {}, deps.fetchImpl);
        const results = (result.results ?? []).slice(0, SEARCH_RESULTS_LIMIT).map((row) => ({
          title: String(row.title ?? ""),
          url: String(row.url ?? ""),
          excerpt: String(row.content ?? "").slice(0, 500),
          published: row.published_date ? String(row.published_date) : null,
        }));
        if (results.length === 0) {
          return { ok: false, code: "no_results", sentence: `مالقيتش حاجة عن «${query}»` };
        }
        // The query in full, in its own field: an excerpt cut at 200 characters can lose the tail of
        // a long query, and the row must always say what was actually asked.
        // The same rows, labelled and ordered by what a person would accept, with the date sentence when
        // the model asked for a day window and the newest row is older than his own date. The raw rows
        // stay beside it: the block is what she reads, and the rows are what a later step checks against.
        const labelled = labelledSearchBlock(result.results ?? [], {
          today: deps.today ?? "",
          dayWindow: range === "day",
        });
        // The order of these fields is the fix for a measured defect, so it is not cosmetic. The loop
        // hands the model this JSON through a 6000-character slice, and the provider's own summary can be
        // 5000 characters by itself. With the block last, a gold or dollar search cut it away entirely and
        // the model, told every number needs its link, wrote empty brackets: «حسب الأسبوع ()». The block
        // and the rows go first, the provider's summary last and short - it is a summary, not a source.
        return {
          ok: true,
          data: searchToolData({
            query,
            answer: typeof result.answer === "string" ? result.answer : null,
            results,
            block: labelled.block,
            newest: labelled.newest,
          }),
          fields: { query },
        };
      } catch {
        return { ok: false, code: "search_failed", sentence: "البحث ماردّش" };
      }
    },
  };

  /**
   * A reminder, made where he said it.
   *
   * The one failure this tool exists for, measured on the live build on 15 Dec: «فكريني بعد عشر
   * دقايق أشرب مياه» was answered with advice to open a reminders app. A person who asks her to
   * remember something and is handed a chore has been refused, and the smallest unit of "she does
   * things" is a row in user_tasks with a time on it.
   *
   * The time is arithmetic here, not a sentence: the model turns «عشر دقايق» into 10 and this
   * multiplies it by 60,000, so a wrong clock can only come from the database. The reply carries the
   * local time back in `at_local`, so the confirmation he reads is the time the row holds.
   */
  const reminder: LoopTool = {
    name: "task.create",
    line:
      "بتعمل تذكير أو مهمة في حسابه في وقت معيّن، وهو بيوصله في ميعاده. arguments: title (مطلوب) — اللي المفروض يحصل، زي «أشرب مياه»؛ after_minutes (مطلوب لما الوقت نسبي) — عدد الدقايق من دلوقتي، «بعد عشر دقايق» = 10. وبعد ما تنجح قوليله الوقت اللي في النتيجة بالظبط، من غير ما تحسبيها بنفسك.",
    kind: "write-own",
    args: ["title", "after_minutes"],
    async run(args, ctx): Promise<LoopToolResult> {
      const title = String(args.title ?? "").trim();
      if (!title) return { ok: false, code: "empty_title", sentence: "مفيش حاجة أذكّره بيها" };
      if (title.length > 120) return { ok: false, code: "title_too_long", sentence: "الجملة طويلة، اختصرها" };
      const minutes = Number(args.after_minutes ?? NaN);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > REMINDER_MAX_MINUTES) {
        return { ok: false, code: "bad_time", sentence: "محتاجة أعرف بعد قد إيه بالظبط، بالدقايق" };
      }
      const runAt = new Date(Date.now() + Math.round(minutes) * 60_000).toISOString();
      const { data, error } = await deps.client.rpc("suly_task_create_for", {
        p_user_id: ctx.userId,
        p_title: title,
        p_brief: title,
        p_cadence: "once",
        p_at_time: null,
        p_weekday: null,
        p_interval_hours: null,
        p_run_at: runAt,
        p_timezone: TASK_TIMEZONE,
        p_source: "chat",
        // The message, and which reminder inside it: two reminders in one message are two rows.
        // What he asked for, not the instant computed from it: the run time carries milliseconds and
        // is recomputed on every call, so hashing it would give a retried reminder a new key.
        p_request_key: taskRequestKey(ctx.requestKey, title, `minutes:${Math.round(minutes)}`),
        // Every task this tool creates is a reminder: one shot, brief equal to the title, at a time.
        // The kind travels in the same call, so the row is born knowing what it is - and the
        // scheduler delivers its line instead of handing the brief to a model that would try to DO
        // it (measured on 16 Dec: «أتصل بأمي» was attempted as a call, and there is no calling tool).
        p_kind: "reminder",
      });
      if (error) {
        return {
          ok: false,
          code: "not_created",
          detail: String((error as { message?: string }).message ?? error),
          sentence: "مقدرتش أظبط التذكير",
        };
      }
      const row = (Array.isArray(data) ? data[0] : data) as { id?: string; next_run_at?: string } | null;
      if (!row?.id) {
        return { ok: false, code: "not_created", detail: "suly_task_create_for returned no row", sentence: "مقدرتش أظبط التذكير" };
      }
      const at = row.next_run_at ?? runAt;
      return {
        ok: true,
        data: { task_id: row.id, title, at, at_local: localTime(at), in_minutes: Math.round(minutes) },
      };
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
        const written = await rememberAccountMemoryResult(deps.client, {
          userId: ctx.userId,
          content: fact,
          kind: "note",
          scope: "person",
          surface: ctx.surface ?? null,
          sourceRef: "direct-loop",
        });
        // A row before returning: the writer's own catch can swallow the cause, so the step row
        // carries what this side knows rather than an empty failure.
        // A refusal is not a failure: nothing was attempted, so nothing failed. «الحفظ ماردّش» for a
        // memory the rule refused is a failure claimed where there was none.
        if (written.refused) {
          return { ok: false, code: "not_saved_by_rule", sentence: "مفيش حاجة اتسجّلت" };
        }
        if (!written.id) {
          return { ok: false, code: "not_saved", detail: "suly_memory_write returned no row", sentence: "الحفظ ماردّش" };
        }
        return { ok: true, data: { saved: true, fact } };
      } catch {
        return { ok: false, code: "save_failed", sentence: "الحفظ ماردّش" };
      }
    },
  };

  const tools = [reminder, document, search, memory];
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

/**
 * Where a turn's work is opened, as the loop sees it.
 *
 * The work door used to be called after the reply was written, which meant a sentence about a
 * delivery could be composed before the row it promised existed. Measured on his own thread on
 * 15 Dec: «هيجيلك في رسالة تانية» three times with no row behind it. So the door is a tool now:
 * the model opens the work, the row is written, the tool answers ok, and only then does she write
 * the sentence. A promise about a later delivery is only made when a job row exists, and this is
 * the thing that makes that rule satisfiable instead of impossible.
 *
 * The door is passed in, never discovered: a surface with no door gets no tool.
 */
export interface WorkOpener {
  (order: { objective: string; expectedSeconds?: number }): Promise<{ enqueued: boolean; jobId?: string; reason?: string }>;
}

export function workOpenTool(open: WorkOpener): LoopTool {
  return {
    name: "work.open",
    line:
      "بتفتحي شغل في الخلفية لما الطلب محتاج أكتر من رد واحد (تلخيص ملف طويل، بحث، تجهيز حاجة). arguments: objective (مطلوب، اللي هيتعمل بالعربي)، expected_seconds اختياري.",
    kind: "write-own",
    args: ["objective"],
    async run(args): Promise<LoopToolResult> {
      const objective = String(args.objective ?? "").trim();
      if (!objective) return { ok: false, code: "empty_objective", sentence: "مفيش طلب أكتبه في الطابور" };
      const seconds = Number(args.expected_seconds);
      const opened: { enqueued: boolean; jobId?: string; reason?: string } = await open({
        objective,
        ...(Number.isFinite(seconds) && seconds > 0 ? { expectedSeconds: Math.round(seconds) } : {}),
      }).catch(() => ({ enqueued: false, reason: "enqueue_failed" }));
      if (!opened.enqueued) {
        return { ok: false, code: opened.reason ?? "not_enqueued", sentence: "مقدرتش أفتح الشغل دلوقتي" };
      }
      return {
        ok: true,
        data: { objective, jobId: opened.jobId ?? null },
        // The job id is the thing a later turn looks up; it must not depend on the front of a string.
        fields: { job_id: opened.jobId ?? null, objective },
        sentence: "الشغل اتفتح في الطابور",
      };
    },
  };
}
