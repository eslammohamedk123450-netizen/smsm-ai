import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { LEARNED_SKILL_SAVED_ACK, saveExplicitTeaching, serveTeachingAck } from "./learned_skill_write.ts";

/**
 * A store that records what was written to it. `existingId: null` is a store that refuses the row
 * (the duplicate case: 23505 makes storeLearnedSkillCandidate return null), so a caller can be held
 * to not promising anything on a null.
 */
function fakeStore(options: { existingId?: string | null } = {}) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const client = {
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push({ table, ...row });
        return {
          select: () => ({
            maybeSingle: async () => ({ data: options.existingId === null ? null : { id: options.existingId ?? "skill-1" }, error: null }),
          }),
        };
      },
      update: (row: Record<string, unknown>) => {
        updates.push({ table, ...row });
        return { eq: async () => ({ error: null }) };
      },
    }),
  };
  return { client, inserts, updates };
}

const TEACHING = "احفظ مهارة: لما أقولك راجعلي عقد، اقرأ بنود الدفع والإنهاء الأول وبعدها اكتب ٣ مخاطر.";

Deno.test("an explicit teaching is written active, with the conversation it came from", async () => {
  const store = fakeStore();
  const savedId = await saveExplicitTeaching({
    supabase: store.client, userId: "user-1", conversationId: "conversation-1",
    request: TEACHING, answer: "تمام، هعملها كده من دلوقتي.",
  });
  assertEquals(savedId, "skill-1");
  assertEquals(store.inserts.length, 1);
  assertEquals(store.inserts[0].status, "active");
  assertEquals(store.inserts[0].source_kind, "conversation");
  assertEquals(store.inserts[0].source_ref, "conversation-1");
});

Deno.test("an ordinary turn writes no skill at all", async () => {
  const store = fakeStore();
  const savedId = await saveExplicitTeaching({
    supabase: store.client, userId: "user-1", conversationId: "conversation-1",
    request: "إيه المهام اللي عندي؟", answer: "عندك مهمة واحدة.",
  });
  assertEquals(savedId, null);
  assertEquals(store.inserts.length, 0);
});

Deno.test("the acknowledgement is served only when a skill was stored", async () => {
  const store = fakeStore();
  const untouched = await serveTeachingAck(store.client, "message-1", "الرد الأصلي.", null);
  assertEquals(untouched, "الرد الأصلي.");
  assertEquals(store.updates.length, 0, "nothing was stored, so nothing may be rewritten");

  const served = await serveTeachingAck(store.client, "message-1", "الرد الأصلي.", "skill-1");
  assertEquals(served, `الرد الأصلي.\n\n${LEARNED_SKILL_SAVED_ACK}`);
  assertEquals(store.updates.length, 1, "the stored row carries the line he read");
  assertEquals(store.updates[0].content, served);
});

Deno.test("a store that refuses the row is silence, not a promise", async () => {
  const store = fakeStore({ existingId: null });
  const savedId = await saveExplicitTeaching({
    supabase: store.client, userId: "user-1", conversationId: "conversation-1",
    request: TEACHING, answer: "تمام.",
  });
  assertEquals(savedId, null);
  const served = await serveTeachingAck(store.client, "message-1", "الرد الأصلي.", savedId);
  assertEquals(served.includes(LEARNED_SKILL_SAVED_ACK), false);
});

Deno.test("the router has no second, unguarded way to write a learned skill", async () => {
  // The reviewer's mutation lived in index.ts, not here: two call sites that each named their own
  // status, and no test watching either. The fix is that there is nothing left to mutate there - the
  // status and the acknowledgement are decided once, in this module, under these tests. This reads
  // the file so a third call site cannot appear quietly.
  const router = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(router.includes("storeLearnedSkillCandidate("), false, "a learned-skill write outside the tested helper");
  assertEquals(router.includes("LEARNED_SKILL_SAVED_ACK"), false, "the acknowledgement named outside the tested helper");
  assertEquals(router.includes(LEARNED_SKILL_SAVED_ACK), false, "the acknowledgement text copied outside the tested helper");
  assertEquals(router.includes("saveExplicitTeaching("), true, "the router no longer saves a teaching at all");
  assertEquals(router.includes("serveTeachingAck("), true, "the router no longer serves the acknowledgement at all");
});
