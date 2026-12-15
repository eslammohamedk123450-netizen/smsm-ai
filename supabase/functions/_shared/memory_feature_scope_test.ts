// The feature tag on account memory, proven where it can be proven without a database.
//
// Two rules live here and both are the quiet failure this is built against:
//   - a turn we cannot place loads no tagged memory (featureFor returns null, and null is what
//     keeps every tagged row out of the read);
//   - a turn that names two features loads neither, because guessing would put one feature's
//     memory into a turn about the other.
//
// The SQL half - that a tagged row is stored with its tag, that the read excludes it without a
// feature, and that a feature's teardown leaves person rows alone - is proved against a real
// Postgres engine in scripts/memory-feature-proof.mjs.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { featureFor, readMemoryContext } from "./memory_scopes.ts";
import { rememberAccountMemory, rememberTurn } from "./account_memory.ts";
import { FAMILY_OFFERS, turnFeatureFor } from "../ai-router/agent/skill_tools.ts";

Deno.test("a turn that names one feature carries that feature", () => {
  assertEquals(featureFor("اعمل شركة تسويق للملابس", FAMILY_OFFERS), "company");
  assertEquals(featureFor("ابعتلي لينك الدعوة بتاعي", FAMILY_OFFERS), "invites");
  assertEquals(featureFor("مساهماتي إيه؟", FAMILY_OFFERS), "contributions");
});

Deno.test("a turn that names no feature carries none, so tagged memory stays out of it", () => {
  assertEquals(featureFor("صباح الخير", FAMILY_OFFERS), null);
  assertEquals(featureFor("", FAMILY_OFFERS), null);
  assertEquals(featureFor("   ", FAMILY_OFFERS), null);
  assertEquals(featureFor("إزاي أطبخ رز؟", FAMILY_OFFERS), null);
});

Deno.test("a turn that names two features carries neither, because the guess would leak one into the other", () => {
  assertEquals(featureFor("ابعت للشركة أمر وابعتلي لينك الدعوة", FAMILY_OFFERS), null);
  assertEquals(featureFor("مساهماتي إيه ولينك الدعوة فين", FAMILY_OFFERS), null);
});

Deno.test("an offer with no usable pattern is skipped, never treated as a match", () => {
  const offers = {
    broken: { intent: undefined as unknown as RegExp },
    company: { intent: /شركة/iu },
  };
  assertEquals(featureFor("اعمل شركة جديدة", offers), "company");
  assertEquals(featureFor("حاجة تانية خالص", offers), null);
});

function stubSupabase(payload: unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    client: {
      rpc: (name: string, args?: Record<string, unknown>) => {
        calls.push({ name, args: args ?? {} });
        return Promise.resolve({ data: payload, error: null });
      },
      // The write now asks which conversation it came from before it stores anything.
      from: () => ({
        select: () => ({
          eq: (_column: string, id: string) => ({
            limit: () => Promise.resolve({
              data: [{ id, title: "تليجرام · طزززززز فيكي", is_test: false }],
              error: null,
            }),
          }),
        }),
      }),
    },
  };
}

Deno.test("the read asks the store for no feature when the turn has none", async () => {
  const { client, calls } = stubSupabase({ person: [], conversation: [], work: {}, company: [], self: [] });
  await readMemoryContext(client, "00000000-0000-4000-8000-000000000001", "صباح الخير");
  assertEquals(calls[0].name, "suly_memory_context");
  assertEquals(calls[0].args.p_feature, null, "null is what keeps a tagged row out of the turn");
});

Deno.test("the read carries the turn's feature, and a tagged row keeps its tag", async () => {
  const { client, calls } = stubSupabase({
    person: [{
      id: "m1",
      content: "الشركة اسمها نور وبتبيع منتجات غذائية",
      kind: "fact",
      title: null,
      surface: null,
      importance: 4,
      updated_at: "2026-12-14T09:00:00Z",
      feature: "company",
    }],
    conversation: [],
    work: {},
    company: [],
    self: [],
  });
  const context = await readMemoryContext(client, "00000000-0000-4000-8000-000000000001", "شركتي عملت ايه", {
    feature: featureFor("شركتي عملت ايه", FAMILY_OFFERS),
  });
  assertEquals(calls[0].args.p_feature, "company");
  assertEquals(context.person.length, 1);
  assertEquals(context.person[0].feature, "company");
});

Deno.test("the write path carries the turn's feature, so a row is never written untagged by accident", async () => {
  const { client, calls } = stubSupabase("memory-id");
  const id = await rememberAccountMemory(client, {
    userId: "00000000-0000-4000-8000-000000000001",
    content: "الشركة اسمها نور وبتبيع منتجات غذائية",
    kind: "fact",
    feature: "company",
    sourceRef: "262836d7-ab0c-4da9-9a33-76b5ae23316e",
  });
  assertEquals(id, "memory-id");
  assertEquals(calls[0].name, "suly_memory_write");
  assertEquals(calls[0].args.p_feature, "company", "a tagged write is what the read rule can exclude");
});

Deno.test("a write with no feature says so, rather than leaving the argument to the store's default", async () => {
  const { client, calls } = stubSupabase("memory-id");
  await rememberAccountMemory(client, {
    userId: "00000000-0000-4000-8000-000000000001",
    content: "بيحب القهوة الصبح من غير سكر",
    kind: "fact",
    sourceRef: "262836d7-ab0c-4da9-9a33-76b5ae23316e",
  });
  assertEquals(calls[0].args.p_feature, null);
});

Deno.test("the turn memory writes the feature the turn was in, and the read looks for the same one", async () => {
  const { client, calls } = stubSupabase("memory-id");
  // A request alone no longer writes a row, so the sentence carries the fact too: the write this
  // test is about is the one that stores something about the person, tagged with the feature.
  const said = "اعمل شركة تسويق للملابس، أنا بشتغل في التسويق";
  await rememberTurn(client, {
    userId: "00000000-0000-4000-8000-000000000001",
    request: said,
    answer: "الشركة بدأت في الأمر ده على: التسويق.",
    surface: "telegram",
    // The agent turn ran a tool; what makes it a row is the fact in it, not the work.
    didWork: true,
    completed: true,
    // Every write names the turn it came from; this test is about the feature tag, not the source.
    conversationId: "262836d7-ab0c-4da9-9a33-76b5ae23316e",
    feature: turnFeatureFor(said),
  });
  assertEquals(calls[0].args.p_feature, "company");
  // One derivation, both sides: the write tags what the read will look for.
  assertEquals(turnFeatureFor(said), featureFor(said, FAMILY_OFFERS));
  // A sentence that names two features carries neither, so its memory is untagged and loads
  // everywhere. That is the direction this fails in, and it is worth naming in a test: an order
  // that also mentions «إعلان» opens the writing door too.
  assertEquals(turnFeatureFor("ابعت للشركة أمر إعلان للعيد"), null);
});
