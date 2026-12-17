import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  classifyProviderFailure,
  decideNext,
  MAX_PARTS,
  mergePartSummaries,
  PART_CONCURRENCY,
  PART_MAX_ATTEMPTS,
  partsCoverageLine,
  runDocumentSummaryParts,
  splitUnits,
  unitsPerPart,
  type PartRow,
  type RangeUnit,
} from "./document_summary_parts.ts";
import { NO_DOCUMENT_SENTENCE } from "./document_summary_job.ts";
import { insertAssistantOnce } from "./chat_work.ts";

// The book is read in parts, at the same time. These pin the properties that make that safe to run
// unattended: the split is fixed before anything is read, one owner per part, a dead part is
// reclaimed on its own, a part that never answers is named as unread instead of summarised as empty,
// and the merge speaks once, in the book's order, as one message.

interface FakeRow {
  id: string;
  part_index: number;
  unit: RangeUnit;
  from_unit: number;
  to_unit: number;
  status: "pending" | "running" | "done" | "failed";
  summary: string | null;
  attempts: number;
  max_attempts: number;
  lease_until: string | null;
  claimed_by: string | null;
  error_code: string | null;
}

/**
 * The parts table, in memory, with the claim's semantics: seed once, skip what another worker holds,
 * take back what a dead worker left, and let only the holder end a part.
 */
function fakeStore(options: { clock: { now: number }; startWith?: Partial<FakeRow>[] }) {
  const rows: FakeRow[] = (options.startWith ?? []).map((row, index) => ({
    id: `part-${index}`,
    part_index: index,
    unit: "page" as RangeUnit,
    from_unit: 1,
    to_unit: 1,
    status: "pending",
    summary: null,
    attempts: 0,
    max_attempts: PART_MAX_ATTEMPTS,
    lease_until: null,
    claimed_by: null,
    error_code: null,
    ...row,
  }));

  const claimLimits: number[] = [];
  const rpc = (name: string, args: Record<string, unknown>): { data: unknown; error: unknown } => {
    if (name === "claim_document_summary_parts") {
      const total = Number(args.p_total_units ?? 0);
      const unit = (String(args.p_unit ?? "page") === "part" ? "part" : "page") as RangeUnit;
      if (total > 0 && rows.length === 0) {
        for (const [index, range] of splitUnits(total).entries()) {
          rows.push({
            id: `part-${index}`,
            part_index: index,
            unit,
            from_unit: range.from,
            to_unit: range.to,
            status: "pending",
            summary: null,
            attempts: 0,
            max_attempts: PART_MAX_ATTEMPTS,
            lease_until: null,
            claimed_by: null,
            error_code: null,
          });
        }
      }
      for (const row of rows) {
        const expired = row.lease_until ? Date.parse(row.lease_until) <= options.clock.now : true;
        if (row.status === "running" && expired && row.attempts >= row.max_attempts) {
          row.status = "failed";
          row.lease_until = null;
          row.error_code = row.error_code ?? "part_lease_expired";
        }
      }
      const limit = Number(args.p_limit ?? 1);
      claimLimits.push(limit);
      const claimed = rows
        .filter((row) => {
          if (row.attempts >= row.max_attempts) return false;
          if (row.status === "pending" || row.status === "failed") return true;
          if (row.status === "running") return !row.lease_until || Date.parse(row.lease_until) <= options.clock.now;
          return false;
        })
        .sort((a, b) => a.part_index - b.part_index)
        .slice(0, limit);
      const lease = Number(args.p_lease_seconds ?? 90);
      for (const row of claimed) {
        row.status = "running";
        row.attempts += 1;
        row.claimed_by = String(args.p_worker_id);
        row.lease_until = new Date(options.clock.now + lease * 1000).toISOString();
        row.error_code = null;
      }
      return { data: claimed.map((row) => ({ ...row })), error: null };
    }
    if (name === "finish_document_summary_part") {
      const row = rows.find((candidate) => candidate.id === String(args.p_part_id));
      if (!row || row.claimed_by !== String(args.p_worker_id) || row.status !== "running") {
        return { data: false, error: null };
      }
      const status = String(args.p_status);
      row.status = status as FakeRow["status"];
      if (status === "done") row.summary = String(args.p_summary ?? "");
      else row.error_code = String(args.p_error_code ?? "part_failed");
      row.lease_until = null;
      return { data: true, error: null };
    }
    if (name === "release_agent_task_job") return { data: true, error: null };
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  };

  const from = (table: string) => {
    if (table !== "document_summary_parts") throw new Error(`unexpected table ${table}`);
    const chain: Record<string, unknown> = {};
    const answer = () => ({
      data: [...rows].sort((a, b) => a.part_index - b.part_index).map((row) => ({ ...row })),
      error: null,
    });
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.order = () => Promise.resolve(answer());
    return chain;
  };

  return { rows, claimLimits, client: { rpc, from } };
}

function harness(options: {
  totalUnits: number;
  unit?: RangeUnit;
  clock: { now: number };
  startWith?: Partial<FakeRow>[];
  failParts?: number[];
  capacityOnce?: number[];
  capacityAlways?: number[];
  concurrency?: number;
  budgetMs?: number;
  noSource?: boolean;
  storedSummary?: string | null;
  /** A push that was attempted and did not land, which is not the same as a summary that was finished. */
  pushLands?: boolean;
  /** Another job answered this turn, so this one delivered nothing. */
  duplicateTurn?: boolean;
}) {
  const unit: RangeUnit = options.unit ?? "page";
  const store = fakeStore({ clock: options.clock, startWith: options.startWith });
  const calls: { from: number; to: number }[] = [];
  const seen: Record<number, number> = {};
  const mergeInputs: string[] = [];
  const delivered: string[] = [];
  const finished: Record<string, unknown>[] = [];
  const source = options.noSource
    ? null
    : {
      unit,
      totalUnits: options.totalUnits,
      read: (from: number, to: number) => {
        calls.push({ from, to });
        return Promise.resolve({ text: `نص ${unit} ${from}-${to}` });
      },
    };
  const saved: string[] = [];
  const deps = {
    client: store.client as never,
    workerId: "worker-a",
    complete: (messages: { role: string; content: string }[], call: { maxTokens: number }) => {
      void call;
      const user = messages[1]?.content ?? "";
      const match = /(\d+)-(\d+)/u.exec(user);
      const from = match ? Number(match[1]) : 0;
      const partIndex = splitUnits(options.totalUnits).findIndex((range) => range.from === from);
      seen[partIndex] = (seen[partIndex] ?? 0) + 1;
      if ((options.failParts ?? []).includes(partIndex)) return Promise.reject(new Error("content_unreadable"));
      if ((options.capacityAlways ?? []).includes(partIndex)) return Promise.reject(new Error("provider_http_429"));
      if ((options.capacityOnce ?? []).includes(partIndex) && seen[partIndex] === 1) {
        return Promise.reject(new Error("provider_http_429"));
      }
      if (messages[0]?.content?.includes("ملخص واحد")) {
        mergeInputs.push(user);
        return Promise.resolve("ملخص الكتاب");
      }
      return Promise.resolve(`ملخص ${from}`);
    },
    source,
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({
        delivered: options.duplicateTurn ? false : options.pushLands !== false,
        messageId: "msg-1",
        reason: options.duplicateTurn ? "duplicate" : undefined,
      });
    },
    finishJob: (input: Record<string, unknown>) => {
      finished.push(input);
      return Promise.resolve(true);
    },
    heartbeat: () => Promise.resolve(),
    // The backoff is proven by the sequence of calls, not by making the test wait for it.
    sleep: () => Promise.resolve(),
    storedSummary: async () => options.storedSummary ?? null,
    saveSummary: async (summary: string) => {
      saved.push(summary);
    },
    concurrency: options.concurrency,
    budgetMs: options.budgetMs,
    now: () => options.clock.now,
  };
  return { store, deps, calls, mergeInputs, delivered, finished, saved, seen };
}

const input = (overrides: Partial<{ pauses: number }> = {}) => ({
  userId: "user-1",
  documentId: "doc-1",
  jobId: "job-1",
  conversationId: "conv-1",
  pauses: overrides.pauses,
});

// --- the split ---------------------------------------------------------------------------------

Deno.test("the split is fixed before anything is read: sixty units are three parts of twenty", () => {
  assertEquals(splitUnits(60), [
    { from: 1, to: 20 },
    { from: 21, to: 40 },
    { from: 41, to: 60 },
  ]);
});

Deno.test("parts are sized, not fixed at ten: 256 units are thirteen, 1,000 are fifty", () => {
  assertEquals(unitsPerPart(60), 20);
  assertEquals(unitsPerPart(256), 20);
  assertEquals(unitsPerPart(1000), 20);
  assertEquals(splitUnits(256).length, 13);
  assertEquals(splitUnits(1000).length, 50);
  // Past about 2,400 units the parts grow instead of multiplying.
  assertEquals(splitUnits(2400).length, MAX_PARTS);
  assertEquals(splitUnits(4800).length, MAX_PARTS);
  assertEquals(unitsPerPart(4800), 40);
});

Deno.test("the ranges cover every unit once, with no gap and no overlap", () => {
  for (const total of [1, 19, 20, 21, 60, 137, 256, 379, 999, 1000, 2400, 5000]) {
    const ranges = splitUnits(total);
    const seen: number[] = [];
    for (const range of ranges) {
      for (let unit = range.from; unit <= range.to; unit += 1) seen.push(unit);
    }
    assertEquals(seen.length, total, `unit count for ${total}`);
    assertEquals(seen[0], 1);
    assertEquals(seen[seen.length - 1], total);
    assertEquals(new Set(seen).size, total, `no unit twice for ${total}`);
  }
});

Deno.test("the live book is covered: 379 stored parts become nineteen parts of twenty", async () => {
  // The book that stopped at part 18 of 379 was stored text, not pages: its ranges are parts.
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, calls, store, delivered } = harness({ totalUnits: 379, unit: "part", clock });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(store.rows.length, 19);
  assertEquals(store.rows[0].unit, "part");
  assertEquals(calls.length, 19);
  assertEquals(Math.max(...calls.map((call) => call.to)), 379);
  assertEquals(delivered.length, 1);
  assert(delivered[0].includes("بيغطي الكتاب كله — 379 جزء"), delivered[0]);
});

// --- one owner per part ------------------------------------------------------------------------

Deno.test("no part is handed to two workers at once", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const store = fakeStore({ clock });
  const { claimParts } = await import("./document_summary_parts.ts");
  const first = await claimParts(store.client, {
    documentId: "doc-1",
    userId: "user-1",
    workerId: "worker-a",
    limit: 3,
    totalUnits: 200,
  });
  const second = await claimParts(store.client, {
    documentId: "doc-1",
    userId: "user-1",
    workerId: "worker-b",
    limit: 3,
  });
  assertEquals(first.map((part) => part.partIndex), [0, 1, 2]);
  assertEquals(second.map((part) => part.partIndex), [3, 4, 5]);
  const overlap = first.filter((part) => second.some((other) => other.partIndex === part.partIndex));
  assertEquals(overlap.length, 0);
});

Deno.test("seeding twice does not split the book twice", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const store = fakeStore({ clock });
  const { claimParts } = await import("./document_summary_parts.ts");
  await claimParts(store.client, { documentId: "doc-1", userId: "user-1", workerId: "worker-a", limit: 1, totalUnits: 256 });
  const afterFirst = store.rows.length;
  await claimParts(store.client, { documentId: "doc-1", userId: "user-1", workerId: "worker-a", limit: 1, totalUnits: 256 });
  assertEquals(store.rows.length, afterFirst);
  assertEquals(afterFirst, 13);
});

Deno.test("a part that dies is reclaimed on its own, and the parts already read are not read again", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, calls, mergeInputs } = harness({
    totalUnits: 60,
    clock,
    startWith: [
      // A worker that died holding part 0: running, lease long expired, one attempt spent.
      { status: "running", claimed_by: "worker-dead", attempts: 1, lease_until: "2026-12-15T20:00:00.000Z", from_unit: 1, to_unit: 20 },
      { status: "done", summary: "ملخص الصفحات 21", attempts: 1, from_unit: 21, to_unit: 40 },
      { status: "pending", from_unit: 41, to_unit: 60 },
    ],
  });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assert(calls.some((call) => call.from === 1), "the dead part is reclaimed");
  assert(!calls.some((call) => call.from === 21), "the finished part is not read again");
  assert(calls.some((call) => call.from === 41), "the untouched part is read");
  assert(mergeInputs[0].includes("ملخص الصفحات 21"), "the finished part's summary is kept in the merge");
});

Deno.test("a worker that lost its part cannot overwrite the one that replaced it", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const store = fakeStore({
    clock,
    startWith: [{
      status: "running",
      claimed_by: "worker-b",
      attempts: 1,
      lease_until: "2026-12-15T21:05:00.000Z",
      from_unit: 1,
      to_unit: 20,
    }],
  });
  const { finishPart } = await import("./document_summary_parts.ts");
  const refused = await finishPart(store.client, {
    partId: "part-0",
    workerId: "worker-a",
    status: "done",
    summary: "ملخص متأخر",
  });
  assertEquals(refused, false);
  assertEquals(store.rows[0].summary, null);
});

// --- the decision ------------------------------------------------------------------------------

const row = (overrides: Partial<PartRow>): PartRow => ({
  id: "p",
  partIndex: 0,
  unit: "page",
  fromUnit: 1,
  toUnit: 20,
  status: "pending",
  summary: null,
  attempts: 0,
  maxAttempts: PART_MAX_ATTEMPTS,
  leaseUntil: null,
  errorCode: null,
  ...overrides,
});

Deno.test("the decision comes from the table alone: claim, wait, merge, empty", () => {
  assertEquals(decideNext([]), { action: "empty" });
  assertEquals(decideNext([row({ status: "pending" })]), { action: "claim" });
  assertEquals(decideNext([row({ status: "failed", attempts: 1 })]), { action: "claim" });
  assertEquals(
    decideNext([row({ status: "running", attempts: 1, leaseUntil: "2026-12-15T21:00:00.000Z" })], Date.parse("2026-12-15T21:05:00Z")),
    { action: "claim" },
    "an expired lease is claimable",
  );
  assertEquals(
    decideNext([row({ status: "running", attempts: 1, leaseUntil: "2026-12-15T21:10:00.000Z" })], Date.parse("2026-12-15T21:05:00Z")),
    { action: "wait" },
    "a live lease belongs to its owner",
  );
  assertEquals(decideNext([row({ status: "done", summary: "x", attempts: 1 })]), {
    action: "merge",
    unread: [],
    allFailed: false,
  });
  assertEquals(
    decideNext([row({ status: "done", summary: "x", attempts: 1 }), row({ status: "failed", attempts: 3 })]),
    { action: "merge", unread: [{ from: 1, to: 20 }], allFailed: false },
    "a dead part never blocks the book",
  );
});

// --- what he reads -----------------------------------------------------------------------------

Deno.test("the coverage line never presents a partial book as the whole", () => {
  assertEquals(partsCoverageLine({ totalUnits: 300, unread: [] }), "(الملخص ده بيغطي الكتاب كله — 300 صفحة.)");
  const partial = partsCoverageLine({ totalUnits: 300, unread: [{ from: 41, to: 60 }] });
  assert(partial.includes("280 صفحة من 300"), partial);
  assert(partial.includes("41-60"), partial);
  assert(!partial.includes("الكتاب كله"), partial);
});

Deno.test("a part that never answers is named as unread, and the book still arrives", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered, finished } = harness({ totalUnits: 60, clock, failParts: [1] });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(result.partsDone, 2);
  assertEquals(result.unread, [{ from: 21, to: 40 }]);
  assert(delivered[0].includes("40 صفحة من 60"), delivered[0]);
  assert(delivered[0].includes("21-40"), delivered[0]);
  assert(!delivered[0].includes("الكتاب كله"), delivered[0]);
  assertEquals(finished[0].status, "completed");
});

Deno.test("a book whose every part failed says the file could not be opened, not a summary of nothing", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered, finished } = harness({ totalUnits: 60, clock, failParts: [0, 1, 2] });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "failed");
  assertEquals(delivered[0], NO_DOCUMENT_SENTENCE);
  assertEquals(finished[0].status, "failed");
});

Deno.test("a job whose turn another job answered is recorded as duplicate, never as completed", async () => {
  const clock = { now: 0 };
  const { deps, finished } = harness({ totalUnits: 60, clock, duplicateTurn: true });
  const outcome = await runDocumentSummaryParts(deps, {
    userId: "user-1",
    jobId: "job-duplicate",
    documentId: "doc-1",
    conversationId: "conv-1",
  });
  assertEquals(finished.length, 1);
  assertEquals(finished[0].status, "duplicate");
  assertEquals(outcome.status, "duplicate");
  assertEquals(outcome.delivered, false);
});

Deno.test("a summary whose push did not land is recorded as partial, never as completed", async () => {
  const clock = { now: 0 };
  const { deps, delivered, finished } = harness({ totalUnits: 60, clock, pushLands: false });
  const outcome = await runDocumentSummaryParts(deps, {
    userId: "user-1",
    jobId: "job-unpushed",
    documentId: "doc-1",
    conversationId: "conv-1",
  });
  assertEquals(delivered.length, 1, "the summary was written once");
  assertEquals(finished.length, 1);
  assertEquals(finished[0].status, "partial", "nothing reached him, so the job is not completed");
  assertEquals((finished[0].result as Record<string, unknown>).delivered, false);
  assertEquals(outcome.delivered, false);
});

Deno.test("a file that could not be opened is said, never summarised as an empty book", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered } = harness({ totalUnits: 60, clock, noSource: true });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "failed");
  assertEquals(delivered[0], NO_DOCUMENT_SENTENCE);
});

Deno.test("the parts are merged in the book's order, not in the order they finished", async () => {
  const mergeInputs: string[] = [];
  const complete = (messages: { role: string; content: string }[], call: { maxTokens: number }) => {
    void call;
    if (messages[0].content.includes("ملخص واحد")) {
      mergeInputs.push(messages[1].content);
      return Promise.resolve("ملخص الكتاب");
    }
    return Promise.resolve("جزء");
  };
  const merged = await mergePartSummaries(
    complete as never,
    [
      { fromUnit: 1, toUnit: 20, summary: "أول" },
      { fromUnit: 21, toUnit: 40, summary: "تاني" },
      { fromUnit: 41, toUnit: 60, summary: "تالت" },
    ],
  );
  assertEquals(merged, "ملخص الكتاب");
  assertEquals(mergeInputs.length, 1);
  assert(mergeInputs[0].indexOf("صفحات 1-20") < mergeInputs[0].indexOf("صفحات 41-60"), mergeInputs[0]);
});

Deno.test("a merge tier that does not answer keeps its parts in order instead of losing the book", async () => {
  const complete = () => Promise.reject(new Error("provider_http_500"));
  const parts = Array.from({ length: 25 }, (_, index) => ({
    fromUnit: index * 20 + 1,
    toUnit: index * 20 + 20,
    summary: `ملخص ${index}`,
  }));
  const merged = await mergePartSummaries(complete as never, parts);
  assert(merged.includes("ملخص 0"), merged.slice(0, 80));
  assert(merged.includes("ملخص 24"), merged.slice(-80));
  assert(merged.indexOf("ملخص 0") < merged.indexOf("ملخص 24"));
});

Deno.test("a run that is out of time hands the book back without speaking and without spending the job", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered, finished } = harness({ totalUnits: 1000, clock, concurrency: 2, budgetMs: 0 });
  const result = await runDocumentSummaryParts(deps, input());
  // Out of time before the first claim: nothing was read, so nothing is said and the job is not ended.
  assertEquals(result.status, "paused");
  assertEquals(delivered.length, 0);
  assertEquals(finished.length, 0);
});

Deno.test("a book handed back too many times is spoken as it stands, with its unread ranges named", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered } = harness({
    totalUnits: 1000,
    clock,
    // Every other part is held by a live lease, so this run can neither read nor wait for ever: it has
    // been handed back twenty times already and now speaks what it has.
    startWith: splitUnits(1000).map((range, index) => ({
      status: index === 0 ? ("done" as const) : ("running" as const),
      summary: index === 0 ? "ملخص 1" : null,
      attempts: index === 0 ? 1 : 1,
      claimed_by: index === 0 ? "worker-a" : "worker-b",
      lease_until: index === 0 ? null : "2026-12-15T21:30:00.000Z",
      from_unit: range.from,
      to_unit: range.to,
    })),
  });
  const result = await runDocumentSummaryParts(deps, input({ pauses: 20 }));
  assertEquals(result.status, "completed");
  assert(delivered[0].includes("مش مقروءة"), delivered[0]);
  assert(delivered[0].includes("20 صفحة من 1000"), delivered[0]);
});

// --- spoken once -------------------------------------------------------------------------------

Deno.test("two merges over the same job write one message, not two", async () => {
  const written: Record<string, unknown>[] = [];
  const client = {
    from: () => ({
      upsert: (row2: Record<string, unknown>) => ({
        select: () => ({
          maybeSingle: () => {
            const exists = written.some((existing) => existing.request_id === row2.request_id);
            if (!exists) written.push(row2);
            return Promise.resolve({ data: exists ? null : { id: `msg-${written.length}` }, error: null });
          },
        }),
      }),
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: written[0] ?? null, error: null }),
          }),
        }),
      }),
    }),
  };
  const first = await insertAssistantOnce(client as never, {
    userId: "user-1",
    conversationId: "conv-1",
    jobId: "job-1",
    text: "الملخص",
  });
  const second = await insertAssistantOnce(client as never, {
    userId: "user-1",
    conversationId: "conv-1",
    jobId: "job-1",
    text: "الملخص",
  });
  assertEquals(first.requestId, second.requestId);
  assertEquals(written.length, 1);
  assertEquals(first.written, true);
  assertEquals(second.written, false);
});

Deno.test("one run reads its parts ten at a time, and every part is read exactly once", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, calls, delivered, store } = harness({ totalUnits: 200, clock });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(store.rows.length, 10);
  assertEquals(result.partsDone, 10);
  assertEquals(calls.length, 10);
  assertEquals(new Set(calls.map((call) => call.from)).size, 10);
  assertEquals(delivered.length, 1);
  assertEquals(PART_CONCURRENCY, 10);
});

Deno.test("the book is read once: a second ask reuses the stored summary instead of merging again", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered, mergeInputs, saved } = harness({
    totalUnits: 60,
    clock,
    storedSummary: "ملخص الكتاب المحفوظ",
  });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(mergeInputs.length, 0, "no merge call at all when the summary is already stored");
  assert(delivered[0].includes("ملخص الكتاب المحفوظ"), delivered[0]);
  assertEquals(saved.length, 0, "a summary that was reused is not stored again");
});

Deno.test("a complete book is stored against its document, once", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, saved } = harness({ totalUnits: 60, clock, storedSummary: null });
  await runDocumentSummaryParts(deps, input());
  assertEquals(saved.length, 1);
  assertEquals(saved[0], "ملخص الكتاب");
});

Deno.test("a partial book is never stored as the book's summary", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, saved, delivered } = harness({ totalUnits: 60, clock, failParts: [1] });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(saved.length, 0, "a summary with an unread range is not stored");
  assert(delivered[0].includes("21-40"), delivered[0]);
});

// --- a provider at capacity is not a part that failed --------------------------------------------

Deno.test("the failure classes are told apart, because \"Error\" told nothing", () => {
  assertEquals(classifyProviderFailure(new Error("provider_http_429")), "capacity");
  assertEquals(classifyProviderFailure(new Error("provider_http_503")), "capacity");
  assertEquals(classifyProviderFailure(new Error("rate limit exceeded")), "capacity");
  assertEquals(classifyProviderFailure(new Error("no_provider_key")), "auth");
  assertEquals(classifyProviderFailure(new Error("provider_http_401")), "auth");
  assertEquals(classifyProviderFailure(new Error("empty_answer")), "empty");
  assertEquals(classifyProviderFailure(new Error("content_unreadable")), "unknown");
});

Deno.test("a provider at capacity is asked again, and the part is not written off", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, store, delivered } = harness({ totalUnits: 60, clock, capacityOnce: [1] });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(result.partsDone, 3, "all three parts are read");
  assertEquals(store.rows[1].status, "done", "the part that was rate-limited is done, not failed");
  assert(delivered[0].includes("الكتاب كله"), "a book with no failed part claims the whole book");
});

Deno.test("a provider that stays at capacity halves the concurrency instead of asking ten at once", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, store } = harness({ totalUnits: 800, clock, concurrency: 10, capacityOnce: [0] });
  await runDocumentSummaryParts(deps, input());
  assert(store.claimLimits[0] === 10, `the first claim is at the ceiling (${store.claimLimits[0]})`);
  assert(store.claimLimits[1] <= 5, `after the push-back the run asks for fewer (${store.claimLimits[1]})`);
});

Deno.test("a part still unanswered after the retries is named by range, and only then", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const { deps, delivered, saved, seen } = harness({ totalUnits: 60, clock, capacityAlways: [1] });
  const result = await runDocumentSummaryParts(deps, input());
  assertEquals(result.status, "completed");
  assertEquals(result.unread, [{ from: 21, to: 40 }]);
  assert(delivered[0].includes("21-40"), delivered[0]);
  assertEquals(saved.length, 0, "a book with an unread range is never stored as the whole book");
  // Four retries in place before the part is written off, and then the claim retries it.
  assert((seen[1] ?? 0) > 4, `the part was re-asked (${seen[1]})`);
});

Deno.test("the log says what failed, not just that something did", async () => {
  const clock = { now: Date.parse("2026-12-15T21:00:00Z") };
  const events: Record<string, unknown>[] = [];
  const { deps } = harness({ totalUnits: 60, clock, capacityAlways: [1] });
  (deps as { log?: (event: Record<string, unknown>) => void }).log = (event: Record<string, unknown>) => events.push(event);
  await runDocumentSummaryParts(deps, input());
  const backedOff = events.filter((event) => event.event === "part_backing_off");
  assert(backedOff.length > 0, "the back-off is logged");
  assert(String(backedOff[0].reason).includes("429"), JSON.stringify(backedOff[0]));
  const failed = events.find((event) => event.event === "part_failed");
  assert(failed && String(failed.reason).includes("429"), JSON.stringify(failed));
});

Deno.test("wiring: a summary that repeats the instruction it was given is cleaned before it is stored", async () => {
  // Measured on the door, 17 Dec: the reply ended with a line of the rule itself. The guard is verbatim
  // and lives at the two places a model's text becomes a summary, so a copied line cannot be stored as
  // part of the book or merged into it.
  const text = await Deno.readTextFile(new URL("./document_summary_parts.ts", import.meta.url));
  assert(
    text.includes("const cleaned = stripCopiedInstruction(answer.trim(), [PART_SYSTEM]);"),
    "the part summary is stored without a check for a copied instruction",
  );
  assert(
    text.includes("const cleaned = stripCopiedInstruction(answer.trim(), [MERGE_SYSTEM]);"),
    "the merged summary is written without a check for a copied instruction",
  );
  assert(
    text.includes("const summary = cleaned.text.slice(0, PART_SUMMARY_CHARS);"),
    "the unchecked text is what gets stored",
  );
});

Deno.test("the three rules that leaked hand over behaviour, not the words to say", async () => {
  // The durable half. A rule written as «قولي X» puts the sentence in the model's mouth; these three
  // were measured leaking, and each one now describes what the reply does instead.
  const parts = await Deno.readTextFile(new URL("./document_summary_parts.ts", import.meta.url));
  const claims = await Deno.readTextFile(new URL("./state_claim_rule.ts", import.meta.url));
  const policy = await Deno.readTextFile(new URL("./integration_policy.ts", import.meta.url));
  assert(!parts.includes("ومتقوليش إنك مش قادرة تفتحه"), "the file rule still hands over the sentence");
  assert(parts.includes("الملف عندك ومتاح ليك، ومتقوليش عكسه"), "the file rule lost the behaviour it states");
  assert(!claims.includes("قولي إنك ما قدرتيش، واعرضي أقرب حاجة"), "the claim rule still hands over the sentence");
  assert(claims.includes("الرد بيقول كده ويقترح أقرب بديل"), "the claim rule lost the behaviour it states");
  assert(!policy.includes("اعتذر، قول بالظبط عملت إيه"), "the apology rule still hands over the sentence");
  assert(policy.includes("الاعتذار بيقول الغلط بالظبط"), "the apology rule lost the behaviour it states");
});
