// supabase/functions/_shared/memory_provenance_test.ts
//
// The writer-side lock on where a memory may come from. Measured 21 Dec: 474 rows in
// `agent_memories`, 417 of them sourced from conversations a measurement opened, all dropped on
// every read by `dropProbeSourced`. The net was catching what nothing stopped being written.

import { isProbeConversation } from "./memory_provenance.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const CONV = "0b7f3a1e-4c2d-4f6a-9b8e-1d2c3b4a5e6f";

function store(row: unknown, options: { error?: string } = {}) {
  return {
    from(table: string) {
      check(table === "suly_conversations", `asked the wrong table: ${table}`);
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () =>
          Promise.resolve(
            options.error ? { data: null, error: { message: options.error } } : { data: row, error: null },
          ),
      };
      return builder;
    },
  };
}

Deno.test("a test conversation is not a place to remember a person from", async () => {
  check(await isProbeConversation(store({ is_test: true, title: "الأولى" }), CONV) === true, "is_test was not refused");
});

Deno.test("the same harness title: the flag decides, not the words", async () => {
  // The reviewer's table. One title, held constant, and only is_test changes - otherwise the title and
  // the flag move together and nothing separates their effects.
  const title = "إيه رأيك في الharness الجديد؟";
  const refused = await isProbeConversation(store({ is_test: true, title }), CONV);
  const written = await isProbeConversation(store({ is_test: false, title }), CONV);
  check(refused === true, "is_test = true with a harness title was not refused");
  check(written === false, "is_test = false with the same harness title was refused");
});

Deno.test("a real conversation that merely says harness still writes", async () => {
  // The reviewer's measurement on 21 Dec: a conversation's title is its first message, so
  // «إيه رأيك في الharness الجديد؟» from a real person carried the word and lost every memory of that
  // conversation. `is_test` is the harness's own flag; a title is a guess about his words.
  check(
    await isProbeConversation(store({ is_test: false, title: "إيه رأيك في الharness الجديد؟" }), CONV) === false,
    "a real conversation was refused because of its title",
  );
});

Deno.test("an ordinary conversation writes", async () => {
  check(await isProbeConversation(store({ is_test: false, title: "الأولى" }), CONV) === false, "a real conversation was refused");
});

Deno.test("a label is not a conversation, and a store that cannot read writes", async () => {
  // The Telegram door names its source «telegram 2026-12-11 16:01»; that is not a uuid and must not
  // cost a lookup, and a fake store in a test has no `from` at all.
  check(await isProbeConversation(store({ is_test: true }), "telegram 2026-12-11 16:01") === false, "a label was looked up");
  check(await isProbeConversation({ rpc: () => Promise.resolve({ data: null }) }, CONV) === false, "a store with no reader refused");
});

Deno.test("a lookup that fails keeps the memory and says so", async () => {
  const original = console.warn;
  const lines: string[] = [];
  console.warn = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  try {
    check(await isProbeConversation(store(null, { error: "boom" }), CONV) === false, "a broken lookup lost the memory");
  } finally {
    console.warn = original;
  }
  check(lines.some((line) => line.includes("memory_provenance_unavailable")), `the failure was silent: ${JSON.stringify(lines)}`);
});
