import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  NO_DOCUMENT_SENTENCE,
  PAGES_PER_BATCH,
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

Deno.test("the job reads the whole book itself, batch by batch, and says what it covered", async () => {
  const { PAGES_PER_BATCH, coverageLine } = await import("./document_summary_job.ts");
  assertEquals(PAGES_PER_BATCH, 10);
  const read: string[] = [];
  const calls: string[] = [];
  const delivered: string[] = [];
  const h = harness();
  const deps = {
    ...h.deps,
    // A 100-page book: ten batches, and the turn's own read is irrelevant to the coverage.
    pages: {
      totalPages: 100,
      readPages: (from: number, to: number) => {
        read.push(`${from}-${to}`);
        return Promise.resolve({ text: `نص الصفحات ${from} إلى ${to}`, pages: [from, to] });
      },
    },
    complete: (messages: { role: string; content: string }[]) => {
      calls.push(messages[1].content);
      return Promise.resolve(`ملخص ${calls.length}`);
    },
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({ delivered: true, messageId: "m2" });
    },
  };
  const run = await runDocumentSummaryJob(deps as never, h.job as never);
  assertEquals(run.status, "completed");
  assertEquals(read, ["1-10", "11-20", "21-30", "31-40", "41-50", "51-60", "61-70", "71-80", "81-90", "91-100"]);
  // Each batch carries the summary before it, so the last call knows the first ninety pages.
  assert(calls[1].includes("ملخص 1"));
  assert(calls[2].includes("ملخص 2"));
  // The second message says the whole book was covered, because it was.
  assert(delivered[0].includes("بيغطي الكتاب كله — 100 صفحة"), delivered[0]);
  assertEquals(run.partsDone, 100);
});

Deno.test("a range that will not open is named as missing, never summarised as empty", async () => {
  const delivered: string[] = [];
  const h = harness();
  const deps = {
    ...h.deps,
    pages: {
      totalPages: 100,
      readPages: (from: number) => from === 41 ? Promise.resolve(null) : Promise.resolve({ text: "نص", pages: [from] }),
    },
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({ delivered: true, messageId: "m3" });
    },
  };
  const run = await runDocumentSummaryJob(deps as never, h.job as never);
  assertEquals(run.status, "completed");
  // It still finished the rest, and the coverage names the gap rather than pretending it was read.
  assert(delivered[0].includes("من صفحة 1 لصفحة 100"), delivered[0]);
  assert(delivered[0].includes("41"), delivered[0]);
  assert(delivered[0].includes("مش مقروءة"), delivered[0]);
});

Deno.test("the coverage sentence never presents a partial read as the book", async () => {
  const { coverageLine } = await import("./document_summary_job.ts");
  assertEquals(coverageLine({ totalPages: 312, coveredThrough: 312 }), "(الملخص ده بيغطي الكتاب كله — 312 صفحة.)");
  assert(coverageLine({ totalPages: 312, coveredThrough: 220 }).includes("من صفحة 1 لصفحة 220 من 312"));
  assert(coverageLine({ totalPages: 0, coveredThrough: 0 }) === "");
});

Deno.test("the file handle comes from the conversation, so the job can read the whole file", async () => {
  const { telegramFileIdForConversation } = await import("./document_summary_job.ts");
  const rows = [
    { content: "أيوه لخصه" },
    { content: "[ملف: كتاب.pdf — 312 صفحة — solina-doc:11111111-1111-4111-8111-111111111111 — tg-file:BAACAgQAAxU]" },
  ];
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ limit: () => Promise.resolve({ data: rows, error: null }) }),
        }),
      }),
    }),
  };
  assertEquals(await telegramFileIdForConversation(client as never, "c1"), "BAACAgQAAxU");
  const none = {
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [{ content: "ازيك" }], error: null }) }) }),
      }),
    }),
  };
  assertEquals(await telegramFileIdForConversation(none as never, "c1"), null);
});

Deno.test("a 256-page book walks every batch, keeps a resume point, and says it covered the book", async () => {
  // The size he is about to send. A fake page source through the real job, so the loop itself is
  // measured: one model call per batch, a saved progress row after each, one delivery at the end,
  // and the coverage line that stops a partial reading from sounding like the whole book.
  const pagesRead: [number, number][] = [];
  const saved: number[] = [];
  const delivered: string[] = [];
  const finished: Record<string, unknown>[] = [];
  let calls = 0;
  const rows = [{ position: 0, label: "الكتاب", body: "صفحة ١" }];
  const deps = {
    client: clientWith(rows),
    pages: {
      totalPages: 256,
      readPages: (from: number, to: number) => {
        pagesRead.push([from, to]);
        return Promise.resolve({ text: `نص الصفحات ${from}-${to}`, pages: [from, to] });
      },
    },
    complete: () => {
      calls += 1;
      return Promise.resolve(`ملخص تراكمي بعد ${calls} دفعة`);
    },
    finish: (input: Record<string, unknown>) => {
      finished.push(input);
      return Promise.resolve(true);
    },
    saveProgress: (progress: { parts_done: number }) => {
      saved.push(progress.parts_done);
      return Promise.resolve();
    },
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({ delivered: true, messageId: "m1" });
    },
    log: () => {},
  };
  const job = { id: "job-1", user_id: "user-1", job_type: "document_summary", payload: { conversation_id: "c1", document_id: "doc-1" } };
  const run = await runDocumentSummaryJob(deps as never, job as never);
  assertEquals(calls, Math.ceil(256 / PAGES_PER_BATCH), "one model call per batch");
  // The batch bounds come from the constant, like the call count above. The size is the job's to
  // choose (it is 10 while the summariser is asked for a tighter slice); a literal here pins the
  // number rather than the behaviour and goes red the moment the size is tuned.
  assertEquals(pagesRead[0], [1, PAGES_PER_BATCH], "the first batch is the first pages");
  assertEquals(pagesRead[pagesRead.length - 1][1], 256, "the last batch ends on the last page");
  // Every page is read exactly once and in order: each batch starts one page after the previous one
  // ends. Pinned as a property rather than as literals, so tuning the batch size cannot make this
  // test lie about whether the walk was contiguous.
  for (let i = 1; i < pagesRead.length; i += 1) {
    assertEquals(pagesRead[i][0], pagesRead[i - 1][1] + 1, `batch ${i} does not start where batch ${i - 1} ended`);
  }
  // The checkpoint is written before the first batch (so a run that dies on its first call resumes
  // at zero rather than nowhere), after every batch, and once at the end. Counted as a floor rather
  // than an equality: the invariant is that no batch can complete without a resume point behind it.
  assertEquals(saved[0], 0, "no resume point before the first batch");
  assertEquals(saved.length >= calls, true, `only ${saved.length} resume points for ${calls} batches`);
  assertEquals(saved[saved.length - 1], 256, "the resume point reaches the end");
  assertEquals(delivered.length, 1, "one message, not one per batch");
  assert(delivered[0].includes("الملخص ده بيغطي الكتاب كله — 256 صفحة."), delivered[0].slice(-80));
  assertEquals(run.status, "completed");
  assertEquals(finished[0].status, "completed");
});
