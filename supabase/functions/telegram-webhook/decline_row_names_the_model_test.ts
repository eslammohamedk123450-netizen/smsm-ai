// What a decline row says.
//
// Measured 22 Dec on the table itself: 85 rows with route='direct_path', all declined, every one of
// them naming gpt-6-luna - because the row wrote MINIMAL_CHAT_MODEL, a constant, instead of the model
// the turn considered. And the two different causes (the lane read threw, the chosen model's key did
// not resolve) both wrote `no_key`, so no row could say why the fast path closed.
//
// A row that names a model it never asked is worse than a blank: it is a fact that is not true.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { declineRowFields, MINIMAL_CHAT_MODEL, noteDecline } from "./minimal_chat.ts";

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

Deno.test("the two causes write two different branches, and only one names a model", async () => {
  // This used to read the source for the two call sites. A purely cosmetic reformat of one call
  // turned it red, so it punished the change it was meant to allow - and it never ran the call site.
  const rows = async (branch: "lane_unavailable" | "key_missing", model: string | null) => {
    const sent: string[] = [];
    const deps = {
      config: { supabaseUrl: "https://example.invalid", serviceRoleKey: "service-key" },
    } as unknown as Parameters<typeof noteDecline>[0];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      sent.push(String(init?.body ?? ""));
      return new Response(null, { status: 201 });
    }) as unknown as Parameters<typeof noteDecline>[1];
    await noteDecline(deps, fetchImpl, {} as Parameters<typeof noteDecline>[2], branch, performance.now(), model);
    return JSON.parse(sent[0]) as Record<string, unknown>;
  };

  const lane = await rows("lane_unavailable", null);
  assertEquals(lane.error_code, "lane_unavailable", "the lane read failing is back to a shared branch");
  assertEquals(lane.model_identifier, null, "a lane that could not be read names no model");

  const key = await rows("key_missing", "deepseek-v4-flash:free");
  assertEquals(key.error_code, "key_missing", "the chosen model's key failing is back to a shared branch");
  assertEquals(key.model_identifier, "deepseek-v4-flash:free", "the chosen model is not named");
});

Deno.test("the model handed to noteDecline is the model the row carries", async () => {
  // The assertions above check the fields and the call sites; neither holds the wire between them,
  // and a noteDecline that passed null into declineRowFields stayed green. This one starts at the
  // row that actually goes to the table.
  const sent: string[] = [];
  const deps = {
    config: { supabaseUrl: "https://example.invalid", serviceRoleKey: "service-key" },
  } as unknown as Parameters<typeof noteDecline>[0];
  const fetchImpl = (async (_url: string, init: { body?: string }) => {
    sent.push(String(init?.body ?? ""));
    return new Response(null, { status: 201 });
  }) as unknown as Parameters<typeof noteDecline>[1];
  const input = {} as Parameters<typeof noteDecline>[2];
  await noteDecline(deps, fetchImpl, input, "key_missing", performance.now(), "deepseek-v4-flash:free");
  assertEquals(sent.length, 1);
  const row = JSON.parse(sent[0]) as Record<string, unknown>;
  assertEquals(row.model_identifier, "deepseek-v4-flash:free", "the row named a model the turn never asked");
  assertEquals(row.error_code, "key_missing");
});
