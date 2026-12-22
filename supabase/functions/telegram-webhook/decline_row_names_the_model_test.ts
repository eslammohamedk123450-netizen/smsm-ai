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
import { askMinimalChat, declineForLaneFailure, declineRowFields, MINIMAL_CHAT_MODEL, noteDecline } from "./minimal_chat.ts";
import type { AgentInput } from "./agent.ts";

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

// ---------------------------------------------------------------------------------------------------
// The two failures, through the door.
//
// The reviewer planted these on 2595ac4c and both stayed green: a call site that does not pass
// `first.model`, and a call site that names the wrong branch. They stayed green because everything
// above drives the decision function, and the decision is not where the bug can live - the call site
// is. So these two go through `askMinimalChat` with a faked `fetchImpl`, the same door a real turn
// uses, and read the row the turn actually posted. Nothing here inspects the source.
//
// What each one holds:
//   - the lane read throwing writes `lane_unavailable` with no model, because no model was chosen;
//   - the chosen model's key failing to resolve writes `key_missing` with that model's name, because
//     a row that says "no model was reached" while a model was reached and its key refused is the
//     wrong fact this whole commit is about.
// ---------------------------------------------------------------------------------------------------

interface PostedCall {
  url: string;
  body: string;
}

function door(options: { laneThrows?: boolean; laneRow?: Record<string, unknown> }) {
  const calls: PostedCall[] = [];
  const json = (value: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } }));
  const fetchImpl = (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    calls.push({ url, body });
    if (url.includes("/rpc/suly_lane_models_with_key")) {
      if (options.laneThrows) return Promise.resolve(new Response("lane read failed", { status: 500 }));
      return json([options.laneRow ?? {}]);
    }
    // The chosen model's key does not resolve: the row comes back with no key in it.
    if (url.includes("suly_service_get_active_provider_key")) return json([]);
    if (url.includes("/rest/v1/")) return json([]);
    return Promise.resolve(new Response("unmocked", { status: 599 }));
  };
  const deps = {
    config: {
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: "https://project.supabase.co/functions/v1/ai-router",
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl,
  } as never;
  const declines = () =>
    calls
      .filter((call) => call.url.includes("/rest/v1/suly_message_model_log"))
      .map((call) => JSON.parse(call.body) as Record<string, unknown>);
  return { deps, declines };
}

function turn(): AgentInput {
  return {
    userId: "u1",
    userEmail: null,
    conversationId: "c1",
    userMessageId: "11111111-1111-4111-8111-111111111111",
    history: [],
    message: "إزيك",
  } as AgentInput;
}

Deno.test("a lane that cannot be read is written as lane_unavailable, with no model named", async () => {
  const h = door({ laneThrows: true });
  await askMinimalChat(h.deps, turn(), { surface: "telegram" });
  const rows = h.declines();
  assertEquals(rows.length, 1, "the turn wrote no decline row at all");
  assertEquals(rows[0].error_code, "lane_unavailable");
  assertEquals(rows[0].model_identifier, null, "a lane that could not be read named a model");
});

Deno.test("a chosen model whose key does not resolve is written as key_missing, naming that model", async () => {
  const h = door({
    laneRow: { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" },
  });
  await askMinimalChat(h.deps, turn(), { surface: "telegram" });
  const rows = h.declines();
  assertEquals(rows.length, 1, "the turn wrote no decline row at all");
  assertEquals(rows[0].error_code, "key_missing");
  assertEquals(rows[0].model_identifier, "gpt-6-luna", "the model that was chosen and refused is not named");
});
