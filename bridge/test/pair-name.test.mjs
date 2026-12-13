// The page may name the machine; the machine's own name is the fallback.
//
// The bridge names itself when it asks for the code (its hostname, or --name). The pairing
// page lets the person type something better. Both are cosmetic, and neither may leave a
// device with an empty name: the column refuses one, and the chat would say «تم ربط جهاز ""».
//
//   node --test test/pair-name.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRelay, consoleChat } from "../../supabase/functions/_shared/device_bridge/core.mjs";

const BASE = "http://relay.test";

function client(relay, { user = "u1" } = {}) {
  return async (path, { method = "GET", body } = {}) => {
    const headers = { "content-type": "application/json" };
    if (user) headers["x-solina-user"] = user;
    const res = await relay.handle(
      new Request(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: res.status, data: await res.json() };
  };
}

async function pairWith(confirmBody, bridgeName = "DESKTOP-4F2K") {
  const relay = createRelay({
    chat: consoleChat({ log: () => {} }),
    identify: async (request) => {
      const user = request.headers.get("x-solina-user");
      return user ? { user_id: user } : null;
    },
    config: { publicUrl: BASE },
  });
  const api = client(relay);
  const started = await api("/v1/pair/start", { method: "POST", body: { device_name: bridgeName, platform: "test" } });
  const confirmed = await api("/v1/pair/confirm", {
    method: "POST",
    body: { code: started.data.code, ...confirmBody },
  });
  return confirmed.data?.device;
}

test("a page that says nothing leaves the machine's own name alone", async () => {
  const device = await pairWith({});
  assert.equal(device.name, "DESKTOP-4F2K");
});

test("a name typed on the page is the one the chat will use", async () => {
  const device = await pairWith({ device_name: "لابتوب سمسم" });
  assert.equal(device.name, "لابتوب سمسم");
});

test("a blank or whitespace name is not a name", async () => {
  const device = await pairWith({ device_name: "   " });
  assert.equal(device.name, "DESKTOP-4F2K");
});

test("a name longer than the column allows is cut, not rejected", async () => {
  const device = await pairWith({ device_name: "x".repeat(200) });
  assert.equal(device.name.length, 60);
});

test("a name that is not a string is ignored", async () => {
  const device = await pairWith({ device_name: { nope: true } });
  assert.equal(device.name, "DESKTOP-4F2K");
});
