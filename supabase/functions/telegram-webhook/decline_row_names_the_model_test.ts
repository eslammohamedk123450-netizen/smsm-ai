// What a decline row says, and who decides what it says.
//
// Measured 22 Dec on the table itself: 91 rows with route='direct_path', all declined, every one of
// them naming gpt-6-luna - because the row wrote MINIMAL_CHAT_MODEL, a constant, instead of the model
// the turn considered. And the two different causes (the lane read threw, the chosen model's key did
// not resolve) both wrote `no_key`, so no row could say why the fast path closed.
//
// A row that names a model it never asked is worse than a blank: it is a fact that is not true.
//
// The first version of this file also read the source for the two call sites. The reviewer planted a
// purely cosmetic reformat of one call - the same arguments across seven lines - and it went red: it
// punished the change it was meant to allow, and it never ran the call site. The decision now lives
// in declineForLaneFailure and the call sites pass it through, so what is tested here is behaviour.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { declineForLaneFailure, declineRowFields, MINIMAL_CHAT_MODEL, noteDecline } from "./minimal_chat.ts";

Deno.test("the row carries the model that was actually considered", () => {
  const row = declineRowFields("key_missing", "deepseek-v4-flash:free", 12);
  assertEquals(row.model_identifier, "deepseek-v4-flash:free");
  assertEquals(row.error_code, "key_missing");
  assertEquals(row.attempt_status, "declined");
  assertEquals(row.route, "direct_path");
});

Deno.test("no model reached is null, never the old constant", () => {
  const row = declineRowFields("lane_unavailable", null, 8);
  assertEquals(row.model_identifier, null);
  assertEquals(row.model_identifier === MINIMAL_CHAT_MODEL, false, "the row named a model it never asked");
});

Deno.test("a negative or fractional duration is written as a whole non-negative number", () => {
  assertEquals(declineRowFields("not_eligible", null, -5).duration_ms, 0);
  assertEquals(declineRowFields("not_eligible", null, 12.6).duration_ms, 13);
});

Deno.test("only the chosen-model failure carries a model, and every failure keeps its own branch", () => {
  const failures = [
    "not_eligible",
    "lane_unavailable",
    "lane_empty",
    "no_key_in_lane",
    "key_missing",
    "classifier_tool",
    "loop_failed",
    "provider_failed",
  ] as const;
  for (const failure of failures) {
    const decision = declineForLaneFailure(failure, "deepseek-v4-flash:free");
    assertEquals(decision.branch, failure, `the branch for ${failure} was rewritten`);
    if (failure === "key_missing") {
      assertEquals(decision.model, "deepseek-v4-flash:free", "the chosen model was dropped");
    } else {
      assertEquals(decision.model, null, `${failure} named a model the turn never asked`);
    }
  }
});

Deno.test("the decision reaches the row that is posted", async () => {
  const rows = async (failure: "lane_unavailable" | "key_missing", model: string | null) => {
    const sent: string[] = [];
    const deps = {
      config: { supabaseUrl: "https://example.invalid", serviceRoleKey: "service-key" },
    } as unknown as Parameters<typeof noteDecline>[0];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      sent.push(String(init?.body ?? ""));
      return new Response(null, { status: 201 });
    }) as unknown as Parameters<typeof noteDecline>[1];
    await noteDecline(
      deps,
      fetchImpl,
      {} as Parameters<typeof noteDecline>[2],
      declineForLaneFailure(failure, model),
      performance.now(),
    );
    return JSON.parse(sent[0]) as Record<string, unknown>;
  };

  const lane = await rows("lane_unavailable", null);
  assertEquals(lane.error_code, "lane_unavailable", "the lane read failing is back to a shared branch");
  assertEquals(lane.model_identifier, null, "a lane that could not be read names no model");

  const key = await rows("key_missing", "deepseek-v4-flash:free");
  assertEquals(key.error_code, "key_missing", "the chosen model's key failing is back to a shared branch");
  assertEquals(key.model_identifier, "deepseek-v4-flash:free", "the chosen model is not named");
});
