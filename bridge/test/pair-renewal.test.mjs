// The pairing code lives ten minutes. A first install can take longer than that: a 45 MB Node
// download, a Windows warning, then signing in to the site. This checks that the window does not
// give up when the code runs out: it takes a new one, stays open, and still connects.
//
//   node bridge/test/pair-renewal.test.mjs

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRelay } from "../../supabase/functions/_shared/device_bridge/core.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = Number(process.env.RENEWAL_PORT ?? 8901);
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = "/tmp/solina-pair-renewal/home";
const PAIR_TTL_MS = 6000;

const relay = createRelay({
  chat: { async askApproval() { return { delivered: false }; }, async tell() { return { delivered: false }; } },
  identify: async (request) => ({ user_id: request.headers.get("x-solina-user") || "demo-user" }),
  config: { publicUrl: BASE, pairTtlMs: PAIR_TTL_MS },
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", BASE);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = new Request(url.toString(), {
    method: req.method,
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")])),
    body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks),
  });
  const response = await relay.handle(request);
  res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
  res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

await rm(HOME, { recursive: true, force: true });
const bridge = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", BASE, "--no-open", "--name", "RENEW-TEST"], {
  env: { ...process.env, HOME },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
bridge.stdout.on("data", (d) => { out += d.toString(); });
bridge.stderr.on("data", (d) => { out += d.toString(); });

const codes = () => [...out.matchAll(/الكود\s+([A-Z0-9]{4}-[A-Z0-9]{4})/g)].map((m) => m[1]);
async function until(fn, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${label}\n--- bridge output ---\n${out}`);
}

let passed = 0;
let failed = 0;
const check = (name, ok, extra = "") => {
  if (ok) { passed += 1; console.log(`  ✓ ${name}`); } else { failed += 1; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
};

console.log("\n=== a code that runs out before the person confirms ===");
const first = await until(() => codes()[0], "the first pairing code");
check("the window shows a pairing code", Boolean(first), first);

const second = await until(() => codes().find((code) => code !== first), "a second code");
check("it takes a new code when the first one expires", Boolean(second) && second !== first, `${first} → ${second}`);
check("the window stays open instead of exiting", !out.includes("مقدرتش أكمل"));

const confirmed = await fetch(`${BASE}/v1/pair/confirm`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-solina-user": "demo-user" },
  body: JSON.stringify({ code: second }),
}).then((response) => response.json());
check("confirming the new code links the machine", confirmed.status === "linked", JSON.stringify(confirmed).slice(0, 160));

await until(() => out.includes("الجهاز اتصل"), "the bridge to connect");
check("the machine connects on the renewed code", true);

const devices = await fetch(`${BASE}/v1/devices`, { headers: { "x-solina-user": "demo-user" } }).then((response) => response.json());
check("the account sees the machine online", devices.devices.some((device) => device.online));

// A window nobody confirms must stop asking rather than renew forever, because every renewal
// is a pairing row on the account. The budget here is one renewal: two codes, then the line
// telling the person to close and reopen, with the window still open and no third code.
console.log("\n=== a window nobody confirms stops asking ===");
const HOME2 = "/tmp/solina-pair-renewal/home2";
await rm(HOME2, { recursive: true, force: true });
const bridge2 = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", BASE, "--no-open", "--name", "RENEW-CAP"], {
  env: { ...process.env, HOME: HOME2, SOLINA_PAIR_RENEWALS: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out2 = "";
bridge2.stdout.on("data", (d) => { out2 += d.toString(); });
bridge2.stderr.on("data", (d) => { out2 += d.toString(); });
const codes2 = () => [...new Set([...out2.matchAll(/الكود\s+([A-Z0-9]{4}-[A-Z0-9]{4})/g)].map((m) => m[1]))];
async function until2(fn, label, timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${label}\n--- bridge output ---\n${out2}`);
}

const first2 = await until2(() => codes2()[0], "the first code of the capped window");
check("it still renews when the first code expires", Boolean(await until2(() => codes2().find((code) => code !== first2), "the one renewal")));
check("it stops asking when the budget runs out", await until2(() => out2.includes("اقفل النافذة وافتحها تاني"), "the give-up line"));
await new Promise((r) => setTimeout(r, 3000));
check("the window is still open when it stops", bridge2.exitCode === null, `exitCode ${bridge2.exitCode}`);
check("it asks for no code past the budget", codes2().length === 2, `${codes2().length} codes: ${codes2().join(", ")}`);
check("it does not claim the device connected", !out2.includes("الجهاز اتصل"));
bridge2.kill("SIGTERM");

bridge.kill("SIGTERM");
server.close();
console.log(`\n=== ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);
