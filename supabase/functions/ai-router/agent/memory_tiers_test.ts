// supabase/functions/ai-router/agent/memory_tiers_test.ts
//
// Each tier, held to its own rule with no store, no model and no network. Each case was run against
// the module before its rule existed and failed for the reason its title names.

import {
  classifyTurn,
  looksSecret,
  MEMORY_LIMITS,
  memoryBlock,
  promoteOnRepeat,
  readForTurn,
  writeTurn,
  type MemoryPort,
  type MemoryRecord,
} from "./memory_tiers.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const AT = "2026-12-09T21:39:00+02:00";

function port(rows: MemoryRecord[] = []): { port: MemoryPort; written: MemoryRecord[] } {
  const written: MemoryRecord[] = [];
  return {
    written,
    port: {
      read: async () => rows,
      write: async (record) => {
        written.push(record);
      },
    },
  };
}

Deno.test("small talk is not stored as anything", () => {
  for (const request of ["السلام عليكم", "تمام", "شكراً", "👍", "مساء الخير!"]) {
    const result = classifyTurn({ request }, AT);
    check(result.length === 1 && result[0].tier === "chatter" && result[0].keep === false, `${request}: ${JSON.stringify(result)}`);
    check(result[0].text === "", "chatter carried text");
    // Named as small talk rather than as "nothing worth keeping": the two are different decisions,
    // and only this one is the rule that polite noise is not a fact.
    check(result[0].why === "small_talk", `${request}: ${result[0].why}`);
  }
});

Deno.test("a statement about him is a fact, with the turn that said it", () => {
  const result = classifyTurn({ request: "أنا ساكن في طنطا وبشتغل في شركة صغيرة" }, AT);
  const fact = result.find((entry) => entry.tier === "fact");
  check(fact, JSON.stringify(result));
  check(fact!.keep === true, "the fact was not kept");
  check(fact!.source === `turn:${AT}`, fact!.source);
});

Deno.test("a rule about how he wants things is a preference, not a fact", () => {
  const result = classifyTurn({ request: "من دلوقتي ابعتلي الملخصات في نقاط قصيرة" }, AT);
  const preference = result.find((entry) => entry.tier === "preference");
  check(preference?.keep === true, JSON.stringify(result));
  check(!result.some((entry) => entry.tier === "fact"), "a rule was filed as a fact");
});

Deno.test("a correction is evidence about a rule, even with no rule word in it", () => {
  const result = classifyTurn({ request: "لأ، أنا قلت لك مفيش إيميل من غير توقيع", correction: true }, AT);
  const preference = result.find((entry) => entry.tier === "preference");
  check(preference?.keep === true, JSON.stringify(result));
  check(preference!.why === "correction", preference!.why);
});

Deno.test("a turn that acted is an episode that carries what it did", () => {
  const result = classifyTurn({ request: "لخص لي الاجتماع", actions: ["writing.proofread"] }, AT);
  const episode = result.find((entry) => entry.tier === "episode");
  check(episode?.keep === true, JSON.stringify(result));
  check(episode!.text.includes("writing.proofread"), episode!.text);
});

Deno.test("the agent's own guess is a candidate, never a fact", () => {
  const result = classifyTurn({ request: "ابعت التقرير", inferred: ["يفضّل الإيميلات قصيرة"] }, AT);
  const candidate = result.find((entry) => entry.tier === "candidate");
  check(candidate?.keep === true, JSON.stringify(result));
  check(!result.some((entry) => entry.tier === "fact"), "a guess was filed as a fact");
});

Deno.test("a credential is never a memory, in any tier", () => {
  check(looksSecret("my key is sk-live-abcdef123456"), "a key was not recognised");
  const result = classifyTurn({ request: "الـ token بتاعي ghp_abcdefgh12345678 خلّيه عندك" }, AT);
  check(result.every((entry) => entry.keep === false), JSON.stringify(result));
  const guess = classifyTurn({ request: "خزّن ده", inferred: ["password= hunter2xyz"] }, AT);
  check(!guess.some((entry) => entry.keep === true), "a secret-shaped guess was kept");
});

Deno.test("a turn with nothing worth keeping writes nothing", () => {
  const result = classifyTurn({ request: "ابعت التقرير بكرة" }, AT);
  check(result.length === 1 && result[0].keep === false, JSON.stringify(result));
  check(result[0].why === "nothing_worth_keeping", result[0].why);
});

Deno.test("a candidate said twice becomes a fact", () => {
  const candidate: MemoryRecord = { tier: "candidate", text: "يفضّل الإيميلات قصيرة", source: "turn:1", at: AT, confirmed: false };
  const seen: MemoryRecord[] = [{ ...candidate, source: "turn:0" }];
  const promoted = promoteOnRepeat(candidate, seen);
  check(promoted.tier === "fact" && promoted.confirmed === true, JSON.stringify(promoted));
  const first = promoteOnRepeat(candidate, []);
  check(first.tier === "candidate", "a single inference was promoted");
});

Deno.test("a read trusts facts over preferences over episodes, and never states a candidate", async () => {
  const rows: MemoryRecord[] = [
    { tier: "episode", text: "لخص الاجتماع", source: "turn:1", at: AT },
    { tier: "candidate", text: "ممكن يفضّل الصبح", source: "turn:2", at: AT, confirmed: false },
    { tier: "preference", text: "الملخصات في نقاط", source: "turn:3", at: AT },
    { tier: "fact", text: "ساكن في طنطا", source: "turn:4", at: AT },
  ];
  const { port: memory } = port(rows);
  const read = await readForTurn(memory, { text: "الملخص" });
  check(read.records.map((record) => record.tier).join(",") === "fact,preference,episode", read.records.map((r) => r.tier).join(","));
  check(read.unconfirmed.length === 1 && read.unconfirmed[0].tier === "candidate", JSON.stringify(read.unconfirmed));

  const block = memoryBlock(read);
  check(block.includes("ساكن في طنطا (turn:4)"), block);
  check(block.includes("ask before stating it as fact"), "the unconfirmed part was not labelled");
  check(!block.includes("[fact] ممكن يفضّل الصبح"), "a candidate was presented as a fact");
});

Deno.test("writing keeps only what was earned, and marks a candidate unconfirmed", async () => {
  const { port: memory, written } = port();
  const classifications = classifyTurn(
    { request: "أنا ساكن في طنطا، وبلاش تبعتها بالليل", actions: ["writing.proofread"], inferred: ["ممكن يحب الصبح"] },
    AT,
  );
  const records = await writeTurn(memory, classifications, AT);

  check(written.length === records.length && records.length > 0, `written ${written.length}`);
  check(written.some((record) => record.tier === "fact"), "the stated fact was not written");
  check(written.some((record) => record.tier === "preference"), "the stated rule was not written");
  check(written.some((record) => record.tier === "episode"), "what ran was not written");
  const candidate = written.find((record) => record.tier === "candidate");
  check(candidate && candidate.confirmed === false, "an inference was written as confirmed");
  check(written.every((record) => record.source.startsWith("turn:")), "a record was written with no source");
  check(written.length <= MEMORY_LIMITS.writesPerTurn, `wrote ${written.length}`);
});
