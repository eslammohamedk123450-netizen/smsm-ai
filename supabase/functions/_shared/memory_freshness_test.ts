// A fact has a date, and the same fact said twice is one row.
//
// Two failures this pins, both from the owner on 15 Dec: an old fact that sounds current is worse
// than a missing one, and two phrasings of one fact both look true. The rules are the ones he
// approved: a stable attribute keeps its weight and only gets its date when it is old; a preference
// or a note loses one rank every 30 days and is carried with its date past 90; two sentences are one
// fact only when their content words are the same, and a negation is not a content word, so the
// newer sentence wins.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { buildMemoryBlock, EMPTY_MEMORY_CONTEXT, type MemoryContext } from "./memory_scopes.ts";
import { factKey } from "./account_memory.ts";

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function row(id: string, content: string, kind: string, importance: number, days: number) {
  return {
    id,
    content,
    kind,
    title: null,
    surface: "telegram",
    importance,
    updated_at: daysAgo(days),
  };
}

function contextWith(person: ReturnType<typeof row>[]): MemoryContext {
  return { ...EMPTY_MEMORY_CONTEXT, person, conversation: [], self: [], company: [] } as MemoryContext;
}

Deno.test("a preference loses rank as it ages, and a stable fact keeps its weight", () => {
  const fresh = row("fresh", "بحب الشاي بالنعناع", "preference", 4, 1);
  const old = row("old", "بحب القهوة السادة", "preference", 4, 75);
  const fact = row("fact", "أنا ساكن في طنطا", "fact", 4, 75);
  const block = buildMemoryBlock(contextWith([old, fresh, fact]), {
    query: "هلا",
    surface: "telegram",
  }).block ?? "";
  // The cap is two now, so the test asks for the order of what is carried rather than all three: the
  // fresh preference is there, and the aged one is either behind it or not carried at all.
  const at = (text: string) => block.indexOf(text);
  assert(at("الشاي بالنعناع") >= 0, block);
  // Restored by the deploy lane at 01:46, 16 Dec. The patch dropped these two assertions when the cap
  // came down to two, and the replacement it left only proves the aged preference is behind the fresh
  // one or absent - which is also satisfied by dropping everything. Put back and run against the
  // patched code: it passes, so the cap of two does keep the stable fact and drop the aged one, and
  // the test was the weaker of the two.
  assert(at("ساكن في طنطا") >= 0, `the stable fact was dropped with the aged preference: ${block}`);
  assert(at("القهوة السادة") < 0 || at("الشاي بالنعناع") < at("القهوة السادة"), `the aged preference did not drop: ${block}`);
});

Deno.test("a row older than ninety days is carried with its date and a line that says to check it", () => {
  const ancient = row("ancient", "بحب القهوة السادة", "preference", 5, 100);
  const block = buildMemoryBlock(contextWith([ancient]), {
    query: "هلا",
    surface: "telegram",
  }).block ?? "";
  const date = ancient.updated_at.slice(0, 10);
  assert(block.includes(date), `the date is missing: ${block}`);
  assert(/قديم|اتأكد|اتأكدي/.test(block), `nothing says to check an old fact: ${block}`);
});

Deno.test("two phrasings of one fact share one key", () => {
  assertEquals(factKey("بحب القهوة السادة"), factKey("أنا بحب القهوة السادة"));
});

Deno.test("a different content word is a different fact", () => {
  assert(factKey("بحب القهوة السادة") !== factKey("بحب القهوة باللبن"), "a preference was eaten by a merge");
});

Deno.test("a negation keeps the key, so the newest sentence wins", () => {
  assertEquals(factKey("بحب القهوة السادة"), factKey("مش بحب القهوة السادة"));
});

Deno.test("a negation over different content words is a different fact", () => {
  assert(
    factKey("بحب القهوة السادة") !== factKey("مش بحب القهوة باللبن"),
    "a different preference was merged into the correction of another",
  );
  assertEquals(factKey("مش بحب القهوة باللبن"), factKey("بحب القهوة باللبن"));
});

Deno.test("an old preference stops passing the gate on a task turn", () => {
  // 120 days old at importance 4 weighs 1, so it is not important enough to ride a turn that is not
  // about him. Reading raw importance here let it through while its ranking had already decayed.
  const old = row("old", "بحب القهوة السادة", "preference", 4, 120);
  const block = buildMemoryBlock(contextWith([old]), {
    query: "ظبط لي ملف الأسعار",
    surface: "telegram",
  }).block ?? "";
  assertEquals(block.includes("القهوة"), false, `an aged preference rode a task turn: ${block}`);
});

Deno.test("a long fact keeps its whole key, so it never misses its own row", () => {
  // The write path used to cap a key at 80 characters while the migration did not. A fourteen-word
  // memory gives a longer signature than that: the migration would key it in full and the next write
  // would cut it, miss, and write a second row - the duplicate this whole change exists to stop.
  // There is no cap on either side now, so two facts that differ in a late word stay apart.
  const base = "بشتغل في شركة سولي وبحب القهوة السادة وبسكن في طنطا وبدرس البرمجة وبحب الشاي بالنعناع وبكره الزحمة وبشتري الكتب";
  const right = `${base} وبحب يسار`;
  const left = `${base} وبحب يمين`;
  const rightKey = factKey(right);
  const leftKey = factKey(left);
  assert(rightKey.length > 80, `the key was cut at ${rightKey.length} characters`);
  assert(leftKey.length > 80, `the key was cut at ${leftKey.length} characters`);
  assert(rightKey !== leftKey, "two facts differing past the eightieth character shared a key");
});
