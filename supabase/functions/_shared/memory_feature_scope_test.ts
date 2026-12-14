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
import { FAMILY_OFFERS } from "../ai-router/agent/skill_tools.ts";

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
