// The connection line in the turn's context. What is proven here: a connected app reads as
// connected, a failed read says "unknown" and never "not connected", the answer is cached for a
// minute per account, and one person's cache is never another person's answer.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { clearConnectionCache, connectionBlock, connectionContextFor } from "./connection_context.ts";

Deno.test("a connected app reads as connected and an unconnected one as unconnected", () => {
  const block = connectionBlock({ gmail: { connected: true }, googledrive: { connected: false } });
  assert(block.includes("Gmail: موصول ✓"), block);
  assert(block.includes("Google Drive: مش موصول ✗"), block);
  assert(block.includes("Google Calendar: مش معروف"), "an app we did not read is unknown, not absent");
});

Deno.test("a failed read says unknown, and never claims the account has nothing connected", () => {
  const block = connectionBlock(null);
  assert(block.includes("مش قادر أتأكد"), block);
  assert(!block.includes("مش موصول"), "a broken read must not read as 'nothing is connected'");
});

Deno.test("the answer is cached for a minute per account, and a fresh one is read again", async () => {
  clearConnectionCache();
  let reads = 0;
  const clock = { value: 1_000_000 };
  const options = {
    userId: "user-1",
    readState: async () => {
      reads += 1;
      return { gmail: { connected: true } };
    },
    now: () => clock.value,
    ttlMs: 60_000,
  };

  await connectionContextFor(options);
  await connectionContextFor(options);
  assertEquals(reads, 1, "two turns inside a minute cost one provider call");

  clock.value += 61_000;
  await connectionContextFor(options);
  assertEquals(reads, 2, "after the minute it is read again");
});

Deno.test("one person's cached answer is never handed to another person", async () => {
  clearConnectionCache();
  const seen: string[] = [];
  const read = (userId: string) => async () => {
    seen.push(userId);
    return { gmail: { connected: userId === "user-a" } };
  };
  const a = await connectionContextFor({ userId: "user-a", readState: read("user-a") });
  const b = await connectionContextFor({ userId: "user-b", readState: read("user-b") });
  assert(a.includes("Gmail: موصول ✓"), a);
  assert(b.includes("Gmail: مش موصول ✗"), b);
  assertEquals(seen, ["user-a", "user-b"]);
});

Deno.test("a failed read is not remembered: the next turn asks again", async () => {
  clearConnectionCache();
  let reads = 0;
  const options = {
    userId: "user-c",
    readState: async () => {
      reads += 1;
      if (reads === 1) throw new Error("provider down");
      return { gmail: { connected: true } };
    },
  };
  const first = await connectionContextFor(options);
  assert(first.includes("مش قادر أتأكد"), first);
  const second = await connectionContextFor(options);
  assert(second.includes("Gmail: موصول ✓"), "the retry gets the real answer");
  assertEquals(reads, 2);
});

Deno.test("an app we could not read is never handed to the model as not connected", () => {
  const block = connectionBlock({ gmail: { connected: true } });
  assert(block.includes("Google Drive: مش معروف"), block);
  assert(block.includes("«مش معروف» مش معناها «مش موصول»"), "the block must name the difference for an app it did not read");
});

Deno.test("an unread state forbids both claims and forbids a connect link", () => {
  // 15 Dec, free_race, no connection read in either turn: «جوجلكالندر مش موصول» for a calendar that is
  // connected, and «سبوتيفاي مش موصول» for a service nobody read. Both offered a connect link. An
  // unknown state must not become a claim, and must not send him to fix something that is not broken.
  const line = connectionBlock(null);
  assert(line.includes("مش قادر أتأكد"), "the unknown is stated");
  assert(line.includes("متقولش إن مفيش اتصال"), "no not-connected claim without a read");
  assert(line.includes("ولا إن فيه اتصال"), "and no connected claim either");
  assert(line.includes("متبعتش لينك ربط"), "and no connect link unless the state said not connected");
});
