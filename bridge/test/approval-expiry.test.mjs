// A card nobody answers must not run later.
//
// The bridge waits on a decision with a deadline. Past it, the answer is "expired" and the
// machine refuses — so an approval left open on a screen overnight is not a standing yes.
//
//   node --test test/approval-expiry.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRelay, consoleChat } from "../../supabase/functions/_shared/device_bridge/core.mjs";

const BASE = "http://relay.test";

function client(relay, { user = "u1", device } = {}) {
  return async (path, { method = "GET", body } = {}) => {
    const headers = { "content-type": "application/json" };
    if (user) headers["x-solina-user"] = user;
    if (device) {
      headers.authorization = `Bearer ${device.token}`;
      headers["x-solina-device"] = device.id;
    }
    const res = await relay.handle(
      new Request(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: res.status, data: await res.json() };
  };
}

async function pairedRelay(overrides = {}) {
  const relay = createRelay({
    chat: consoleChat({ log: () => {} }),
    identify: async (request) => {
      const user = request.headers.get("x-solina-user");
      return user ? { user_id: user } : null;
    },
    config: { publicUrl: BASE, ...overrides },
  });
  const asUser = client(relay);
  const started = await asUser("/v1/pair/start", { method: "POST", body: { device_name: "PC", platform: "test" } });
  await asUser("/v1/pair/confirm", { method: "POST", body: { code: started.data.code } });
  const polled = await relay.handle(
    new Request(`${BASE}/v1/pair/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: started.data.code, secret: started.data.secret }),
    }),
  ).then((r) => r.json());
  const device = { id: polled.device_id, token: polled.device_token };
  return { relay, asUser, asDevice: client(relay, { device }), device };
}

test("an approval that is never answered expires, and the machine refuses", async () => {
  const { asUser, asDevice, device } = await pairedRelay({ approvalTtlMs: 300 });

  const job = (await asUser("/v1/agent/run", {
    method: "POST",
    body: { device_id: device.id, action: "shell.run", args: { command: "echo nope" } },
  })).data.job;

  const taken = await asDevice("/v1/jobs/next", { method: "POST", body: { wait_seconds: 0 } });
  assert.equal(taken.data.job.id, job.id);

  const asked = await asDevice(`/v1/jobs/${job.id}/approval-request`, {
    method: "POST",
    body: { device_id: device.id, summary: { command: "echo nope" } },
  });
  assert.equal(asked.data.status, "waiting_approval");

  await new Promise((resolve) => setTimeout(resolve, 450));

  const decision = await asDevice(`/v1/jobs/${job.id}/decision`, { method: "POST", body: { device_id: device.id } });
  assert.equal(decision.data.decision, "expired");

  const late = await asUser(`/v1/approvals/${job.id}/decide`, { method: "POST", body: { decision: "approved" } });
  assert.equal(late.data.status, "expired", "a late yes cannot revive an expired card");
});

test("a decision is refused while the job is not waiting, and by a different account", async () => {
  const { relay, asUser, asDevice, device } = await pairedRelay();

  const job = (await asUser("/v1/agent/run", {
    method: "POST",
    body: { device_id: device.id, action: "shell.run", args: { command: "echo hi" } },
  })).data.job;

  const tooEarly = await asUser(`/v1/approvals/${job.id}/decide`, { method: "POST", body: { decision: "approved" } });
  assert.equal(tooEarly.status, 409, "nothing to decide before the machine asks");

  await asDevice("/v1/jobs/next", { method: "POST", body: { wait_seconds: 0 } });
  await asDevice(`/v1/jobs/${job.id}/approval-request`, {
    method: "POST",
    body: { device_id: device.id, summary: { command: "echo hi" } },
  });

  const stranger = client(relay, { user: "u2" });
  const other = await stranger(`/v1/approvals/${job.id}/decide`, { method: "POST", body: { decision: "approved" } });
  assert.equal(other.status, 403, "another account cannot approve on this machine");
});
