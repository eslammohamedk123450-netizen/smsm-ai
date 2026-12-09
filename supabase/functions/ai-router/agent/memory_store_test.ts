// supabase/functions/ai-router/agent/memory_store_test.ts
//
// The whole path, end to end: his words → the tier rules → the store → a later turn reading it back.
// The store is a fake with the same call shapes as Supabase, so this runs with no network and no key,
// and it is the same code the live path would run.

import { classifyTurn, readForTurn, writeTurn } from "./memory_tiers.ts";
import {
  stableItemId,
  supabaseMemoryPort,
  supabaseTaskStatePort,
  type StoreInput,
} from "./memory_store.ts";
import { stateFrom, type StateItem } from "./task_state.ts";
import { runHeadTurn, type HeadModel, type HeadStage } from "./head.ts";
import { StepStream } from "./steps.ts";
import type { LiveSkill } from "./staged_loop.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

type Row = Record<string, unknown>;

/** A Supabase-shaped fake: the same chained calls, an in-memory table per name. */
function fakeDb() {
  const tables: Record<string, Row[]> = { agent_memories: [], agent_task_state: [] };
  let counter = 0;

  const matches = (row: Row, filters: Array<[string, unknown]>) => filters.every(([column, value]) => row[column] === value);

  function from(name: string) {
    const filters: Array<[string, unknown]> = [];
    let orderBy: { column: string; ascending: boolean } | null = null;
    let max = Number.POSITIVE_INFINITY;

    const builder: any = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      in: (column: string, values: unknown[]) => {
        filters.push([column, values]);
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        orderBy = { column, ascending: options?.ascending !== false };
        return builder;
      },
      limit: (value: number) => {
        max = value;
        return builder;
      },
      insert: (row: Row) => {
        counter += 1;
        tables[name].push({ id: `row-${counter}`, created_at: `2026-12-09T21:0${counter % 10}:00+02:00`, ...row });
        return Promise.resolve({ data: null, error: null });
      },
      update: (patch: Row) => ({
        eq: (column: string, value: unknown) => {
          for (const row of tables[name]) if (row[column] === value) Object.assign(row, patch);
          return Promise.resolve({ data: null, error: null });
        },
      }),
      upsert: (rows: Row[], options?: { onConflict?: string }) => {
        const key = (options?.onConflict ?? "id").split(",");
        for (const row of rows) {
          const found = tables[name].find((existing) => key.every((column) => existing[column] === row[column]));
          if (found) Object.assign(found, row);
          else tables[name].push({ ...row });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => {
        let rows = tables[name].filter((row) =>
          filters.every(([column, value]) =>
            Array.isArray(value) ? value.includes(row[column]) : row[column] === value,
          ),
        );
        if (orderBy) {
          const { column, ascending } = orderBy as { column: string; ascending: boolean };
          rows = [...rows].sort((a, b) => {
            const left = String(a[column] ?? "");
            const right = String(b[column] ?? "");
            return ascending ? left.localeCompare(right) : right.localeCompare(left);
          });
        }
        return Promise.resolve({ data: rows.slice(0, max), error: null }).then(resolve);
      },
    };
    return builder;
  }

  const supabase = {
    from,
    rpc: (name: string, args: Row) => {
      if (name === "get_relevant_memories_tiered") {
        const tiers = Array.isArray(args.p_tiers) ? args.p_tiers : null;
        const rows = tables.agent_memories
          .filter((row) => row.user_id === args.p_user_id)
          .filter((row) => !tiers || tiers.includes(row.tier))
          .slice(0, Number(args.match_count ?? 5));
        return Promise.resolve({ data: rows, error: null });
      }
      if (name === "agent_due_task_state") {
        const now = Date.parse(String(args.p_now));
        const rows = tables.agent_task_state
          .filter((row) => row.user_id === args.p_user_id)
          .filter((row) => row.state === "open" || row.state === "waiting_on_user")
          .filter((row) => row.due_at && Date.parse(String(row.due_at)) <= now);
        return Promise.resolve({ data: rows, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
    },
  };

  return { tables, supabase };
}

const USER = "user-1";
const AT = "2026-12-09T21:39:00+02:00";

function store(supabase: any): StoreInput {
  return { supabase, userId: USER };
}

Deno.test("a «تمام» turn writes no memory row at all", async () => {
  const { tables, supabase } = fakeDb();
  const memory = supabaseMemoryPort(store(supabase));

  for (const request of ["تمام", "شكراً", "السلام عليكم", "👍"]) {
    const classifications = classifyTurn({ request }, AT);
    // Pinned to the tier, not only to the row count: the turn has to be recognised as chatter,
    // not merely fall through to a path that happens to write nothing today.
    check(classifications.length === 1, `${request}: ${classifications.length} classifications`);
    check(classifications[0].tier === "chatter", `${request} was classified ${classifications[0].tier}`);
    check(classifications[0].keep === false, `${request} was kept`);
    check(classifications[0].why === "small_talk", `${request} was stopped by ${classifications[0].why}, not the small-talk rule`);
    await writeTurn(memory, classifications, AT);
  }

  check(tables.agent_memories.length === 0, `wrote ${tables.agent_memories.length} rows for small talk`);
});

Deno.test("a stated preference is written as a preference and read back on a later turn", async () => {
  const { tables, supabase } = fakeDb();
  const memory = supabaseMemoryPort(store(supabase));

  // Turn one: he states a rule, once.
  const first = classifyTurn({ request: "من دلوقتي ابعتلي الملخصات في نقاط قصيرة" }, AT);
  await writeTurn(memory, first, AT);
  const written = tables.agent_memories;
  check(written.length === 1, `rows: ${written.length}`);
  check(written[0].tier === "preference", String(written[0].tier));
  check(String(written[0].source).startsWith("turn:"), String(written[0].source));

  // Turn two, a different request: the rule comes back without him repeating it.
  const read = await readForTurn(memory, { text: "لخص لي التقرير" });
  check(read.records.some((record) => record.tier === "preference" && record.text.includes("نقاط قصيرة")), JSON.stringify(read.records));
  check(read.records[0].source === written[0].source, "the read lost where the line came from");
});

Deno.test("a correction is stored as a preference, not as chatter", async () => {
  const { tables, supabase } = fakeDb();
  const memory = supabaseMemoryPort(store(supabase));
  await writeTurn(memory, classifyTurn({ request: "لأ، قلت لك مفيش إيميل من غير توقيع", correction: true }, AT), AT);

  check(tables.agent_memories.length === 1, `rows: ${tables.agent_memories.length}`);
  check(tables.agent_memories[0].tier === "preference", String(tables.agent_memories[0].tier));
  check(tables.agent_memories[0].confirmed === true, "a correction was stored as unconfirmed");
});

Deno.test("an inference said twice is promoted to a fact, in place, not duplicated", async () => {
  const { tables, supabase } = fakeDb();
  const memory = supabaseMemoryPort(store(supabase));
  const inferred = ["يفضّل الإيميلات قصيرة"];

  await writeTurn(memory, classifyTurn({ request: "ابعت التقرير", inferred }, AT), AT);
  check(tables.agent_memories.length === 1 && tables.agent_memories[0].tier === "candidate", JSON.stringify(tables.agent_memories));
  check(tables.agent_memories[0].confirmed === false, "a first inference was stored as confirmed");

  await writeTurn(memory, classifyTurn({ request: "ابعت التقرير تاني", inferred }, "2026-12-09T22:10:00+02:00"), "2026-12-09T22:10:00+02:00");
  check(tables.agent_memories.length === 1, `the promotion made a second row: ${tables.agent_memories.length}`);
  check(tables.agent_memories[0].tier === "fact", String(tables.agent_memories[0].tier));
  check(tables.agent_memories[0].confirmed === true, "the promoted line is still unconfirmed");
});

Deno.test("task state round-trips, and the same work keeps one row", async () => {
  const { tables, supabase } = fakeDb();
  const tasks = supabaseTaskStatePort(store(supabase));

  const open: StateItem = { id: "t1", outcome: "مراجعة العقد", state: "open", at: AT };
  await tasks.write(USER, [open]);
  const firstId = tables.agent_task_state[0].item_id;
  check(firstId === await stableItemId("مراجعة العقد"), `${firstId}`);

  // A later turn touches the same work: one row, updated, not a second one.
  await tasks.write(USER, [{ ...open, state: "done", evidence: "drive.read" }]);
  check(tables.agent_task_state.length === 1, `rows: ${tables.agent_task_state.length}`);

  const read = await tasks.read(USER);
  check(read.length === 1 && read[0].state === "done", JSON.stringify(read));
  check(read[0].evidence === "drive.read", String(read[0].evidence));
});

Deno.test("a task carried in as open cannot be reported done on a real turn", async () => {
  const { supabase } = fakeDb();
  const tasks = supabaseTaskStatePort(store(supabase));
  await tasks.write(USER, [{ id: "t9", outcome: "مراجعة العقد", state: "open", at: "2026-12-08T10:00:00+02:00" }]);
  const priorState = await tasks.read(USER);

  const answers: Record<string, string> = {
    thinking: JSON.stringify({ known: [], gaps: [], approach: "ألخص النص", done: ["الملخص فيه المواعيد"] }),
    organising: JSON.stringify([{ id: "t1", outcome: "ملخص الاجتماع", needs: [], owner: "agent" }]),
    planning: JSON.stringify([{ task: "t1", skill: "writing.proofread", input: { text: "أ" }, why: "بلخص النص" }]),
    reporting: "خلصت كل حاجة، الشغل كله تمام.",
    review: '{"verdict":"pass","problems":[]}',
  };
  const model: HeadModel = async (call) => answers[call.stage as HeadStage] ?? "";

  const live: LiveSkill[] = [{ id: "writing.proofread", description: "يلخص نصاً.", effect: "read", tier: "act" }];
  const skills = {
    live: () => live,
    run: async (): Promise<SkillResult> => ({ ok: true, text: "الاجتماع بكرة الساعة ١٠" }),
  };

  const stream = new StepStream();
  const turn = await runHeadTurn({
    request: "لخص لي الاجتماع",
    today: "2026-12-09",
    model,
    skills,
    skillContext: { supabase: null, userId: USER } as unknown as SkillContext,
    steps: stream,
    priorState,
  });

  check(turn.answer.includes("مش كل حاجة خلصت"), turn.answer);
  check(turn.answer.includes("مراجعة العقد"), turn.answer);
  const carried = turn.state?.items.find((item) => item.outcome === "مراجعة العقد");
  check(carried?.state === "open", JSON.stringify(turn.state?.items));

  // And what the turn says is what gets persisted: the open item is still open afterwards.
  await tasks.write(USER, turn.state!.items);
  const after = await tasks.read(USER);
  check(after.find((item) => item.outcome === "مراجعة العقد")?.state === "open", JSON.stringify(after));
});

Deno.test("state survives a turn that does not touch it, through the store", async () => {
  const { supabase } = fakeDb();
  const tasks = supabaseTaskStatePort(store(supabase));
  await tasks.write(USER, [{ id: "t9", outcome: "مراجعة العقد", state: "open", at: AT }]);

  const prior = await tasks.read(USER);
  const state = stateFrom({
    at: "2026-12-09T23:00:00+02:00",
    organised: { tasks: [{ id: "t1", outcome: "ملخص", needs: [], owner: "agent" }], order: ["t1"], ready: ["t1"] },
    plan: [{ task: "t1", skill: "writing.proofread", input: {}, why: "بلخص" }],
    ledger: [],
    prior,
  });
  check(state.items.find((item) => item.outcome === "مراجعة العقد")?.state === "open", JSON.stringify(state.items));
  check(state.items.find((item) => item.outcome === "ملخص")?.state === "open", "an unrun task was marked done");
});
