import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSelftestHandler, type SelftestOutcome } from "./handler.ts";

const SERVICE_KEY = "service-role-key";

function handlerWith(outcome: SelftestOutcome) {
  const calls: Array<{ userId: string; code: string }> = [];
  const handler = createSelftestHandler({
    serviceRoleKey: () => SERVICE_KEY,
    ownerUserId: () => "owner-1",
    report: (input) => {
      calls.push({ userId: input.userId, code: input.code });
      return Promise.resolve(outcome);
    },
  });
  return { handler, calls };
}

function request(headers: Record<string, string> = {}, body?: unknown, method = "POST"): Request {
  return new Request("https://example.test/functions/v1/sentry-selftest", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

Deno.test("selftest: only the service role key may ask", async () => {
  const { handler, calls } = handlerWith("sent");
  assertEquals((await handler(request())).status, 401);
  assertEquals((await handler(request({ authorization: "Bearer wrong" }))).status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("selftest: a GET is refused", async () => {
  const { handler } = handlerWith("sent");
  assertEquals((await handler(request({ authorization: `Bearer ${SERVICE_KEY}` }, undefined, "GET"))).status, 405);
});

Deno.test("selftest: one event for the owner's account by default", async () => {
  const { handler, calls } = handlerWith("sent");
  const response = await handler(request({ authorization: `Bearer ${SERVICE_KEY}` }));
  const body = await response.json();
  assertEquals(response.status, 200);
  assertEquals(body.outcome, "sent");
  assertEquals(body.ingestible, true);
  assertEquals(calls, [{ userId: "owner-1", code: "selftest" }]);
});

Deno.test("selftest: a value that cannot ingest says so, plainly", async () => {
  const { handler } = handlerWith("not_a_dsn");
  const body = await (await handler(request({ authorization: `Bearer ${SERVICE_KEY}` }))).json();
  assertEquals(body.ingestible, false);
  assertEquals(String(body.note).includes("not a DSN"), true);
});

Deno.test("selftest: the caller may name another account", async () => {
  const { handler, calls } = handlerWith("failed");
  await handler(request({ authorization: `Bearer ${SERVICE_KEY}` }, { user_id: "user-9" }));
  assertEquals(calls[0].userId, "user-9");
});
