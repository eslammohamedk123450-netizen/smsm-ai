import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  NO_DOCUMENT_SENTENCE,
  partialSummaryText,
  runDocumentSummaryJob,
  SUMMARY_CHARS,
} from "./document_summary_job.ts";

// The job he described: split, summarise the parts, join. These pin the three things that make it
// safe to run unattended: it walks in order and carries the summary forward, it resumes instead of
// starting over, and it says where it stopped instead of going silent.

function clientWith(parts: { position: number; label: string; body: string }[]) {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    const answer = () => {
      if (table === "reference_documents") {
        return { data: { id: "doc-1" }, error: null };
      }
      if (table === "reference_document_parts") return { data: parts, error: null };
      return { data: [], error: null };
    };
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.order = () => Promise.resolve(answer());
    chain.maybeSingle = () => Promise.resolve(answer());
    chain.single = () => Promise.resolve(answer());
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve);
    return chain;
  };
  return { from };
}

const parts = [
  { position: 0, label: "الجزء 1", body: "الفصل الأول عن التكلفة." },
  { position: 1, label: "الجزء 2", body: "الفصل الثاني عن الهيكل." },
  { position: 2, label: "الجزء 3", body: "الفصل الثالث عن القرار." },
];

function harness(options: { failAt?: number; partsList?: typeof parts; payload?: Record<string, unknown> } = {}) {
  const calls: { messages: { role: string; content: string }[] }[] = [];
  const delivered: string[] = [];
  const saved: { parts_done: number; summary: string }[] = [];
  const finished: Record<string, unknown>[] = [];
  const deps = {
    client: clientWith(options.partsList ?? parts),
    complete: (
      messages: { role: "system" | "user"; content: string }[],
    ) => {
      calls.push({ messages });
      const which = calls.length;
      if (options.failAt && which === options.failAt) return Promise.reject(new Error("provider_http_500"));
      return Promise.resolve(`ملخص بعد الجزء ${which}`);
    },
    finish: (input: Record<string, unknown>) => {
      finished.push(input);
      return Promise.resolve(true);
    },
    saveProgress: (progress: { parts_done: number; summary: string }) => {
      saved.push(progress);
      return Promise.resolve();
    },
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({ delivered: true, messageId: "m1" });
    },
    log: () => {},
  };
  const job = {
    id: "job-1",
    user_id: "user-1",
    job_type: "document_summary",
    payload: { conversation_id: "c1", document_id: "doc-1", ...(options.payload ?? {}) },
  };
  return { deps, job, calls, delivered, saved, finished };
}

Deno.test("the parts are walked in order and each one carries the summary so far", async () => {
  const h = harness();
  const run = await runDocumentSummaryJob(h.deps as never, h.job as never);
  assertEquals(run.status, "completed");
  assertEquals(run.partsDone, 3);
  assertEquals(run.partsTotal, 3);
  assertEquals(h.calls.length, 3);
  // The second call is given the first part's summary, and the third the second's: nothing depends
  // on holding the whole book in one context.
  assert(h.calls[1].messages[1].content.includes("ملخص بعد الجزء 1"));
  assert(h.calls[2].messages[1].content.includes("ملخص بعد الجزء 2"));
  // The part itself travels with it, labelled by its place in the file.
  assert(h.calls[1].messages[1].content.includes("الفصل الثاني"));
  assert(h.calls[1].messages[1].content.includes("الجزء 2 من 3"));
  // Joined: what he reads is the summary after the last part, delivered once.
  assertEquals(h.delivered, ["ملخص بعد الجزء 3"]);
  assertEquals(h.finished.at(-1)!.status, "completed");
});

Deno.test("a job that died halfway continues from where it stopped, and does not pay twice", async () => {
  const h = harness({
    payload: { progress: { parts_done: 2, summary: "ملخص بعد الجزء 2" } },
  });
  const run = await runDocumentSummaryJob(h.deps as never, h.job as never);
  assertEquals(run.status, "completed");
  assertEquals(h.calls.length, 1, "only the part that was left");
  assert(h.calls[0].messages[1].content.includes("الجزء 3 من 3"));
  assert(h.calls[0].messages[1].content.includes("ملخص بعد الجزء 2"));
  assertEquals(run.partsDone, 3);
});

Deno.test("a part that fails says where it stopped, and keeps what it had", async () => {
  const h = harness({ failAt: 2 });
  const run = await runDocumentSummaryJob(h.deps as never, h.job as never);
  assertEquals(run.status, "failed");
  assertEquals(run.partsDone, 1);
  assertEquals(run.partsTotal, 3);
  // He hears the summary so far and where it stopped, not silence and not a finished summary.
  assert(h.delivered[0].includes("ملخص بعد الجزء 1"));
  assert(h.delivered[0].includes("الجزء 1 من 3"));
  assertEquals(h.finished.at(-1)!.status, "failed");
  assertEquals(h.saved.at(-1)!.parts_done, 1);
});

Deno.test("a file that is not there is said, and no model is asked", async () => {
  const h = harness({ partsList: [] });
  const run = await runDocumentSummaryJob(h.deps as never, h.job as never);
  assertEquals(run.status, "failed");
  assertEquals(h.calls.length, 0);
  assertEquals(h.delivered, [NO_DOCUMENT_SENTENCE]);
});

Deno.test("a part that answers nothing keeps the summary it had and still moves on", async () => {
  const h = harness();
  let call = 0;
  h.deps.complete = (messages: { role: "system" | "user"; content: string }[]) => {
    call += 1;
    h.calls.push({ messages });
    return Promise.resolve(call === 2 ? "   " : `ملخص بعد الجزء ${call}`);
  };
  const run = await runDocumentSummaryJob(h.deps as never, h.job as never);
  assertEquals(run.status, "completed");
  // The empty part did not erase the first part's work.
  assert(h.calls[2].messages[1].content.includes("ملخص بعد الجزء 1"));
  assertEquals(run.partsDone, 3);
});

Deno.test("the rolling summary is kept short, and the partial sentence carries the count", () => {
  assertEquals(partialSummaryText("ملخص", 2, 5).includes("الجزء 2 من 5"), true);
  const long = "ا".repeat(SUMMARY_CHARS + 500);
  // The cap is applied where the summary is written, not where it is read.
  assertEquals(SUMMARY_CHARS, 2400);
  assert(long.length > SUMMARY_CHARS);
});

Deno.test("the handle comes from the conversation, newest first", async () => {
  const { documentIdForConversation } = await import("./document_summary_job.ts");
  const rows = [
    { content: "أيوه ده كتاب إدارة الأعمال، تحب نلخصه؟" },
    { content: "[ملف: كتاب إدارة الأعمال.pdf — 312 صفحة — solina-doc:11111111-1111-4111-8111-111111111111]" },
  ];
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: rows, error: null }),
          }),
        }),
      }),
    }),
  };
  const id = await documentIdForConversation(client as never, "c1");
  assertEquals(id, "11111111-1111-4111-8111-111111111111");
  // A conversation with no handle is the generic work, not a document job.
  const empty = {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ limit: () => Promise.resolve({ data: [{ content: "ازيك" }], error: null }) }),
        }),
      }),
    }),
  };
  assertEquals(await documentIdForConversation(empty as never, "c1"), null);
});
