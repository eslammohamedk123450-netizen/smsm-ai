// End to end: a real machine connects, a real action runs, and a sensitive one waits for a person.
//
//   node test/e2e.mjs
//
// It starts the relay, starts the bridge as a separate process (a real second machine as far as
// the relay knows), pairs it, and drives the whole loop over HTTP — the same endpoints the bot
// and the web page call. Everything it asserts is printed, so the run is its own evidence.

import { spawn } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = Number(process.env.E2E_PORT ?? 8899);
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = "/tmp/solina-e2e/home";
const EXTRA = "/tmp/solina-e2e/projects";
const USER = "user-demo-1";

let passed = 0;
let failed = 0;
function check(name, condition, extra = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = "GET", body, user = USER, device } = {}) {
  const headers = { "content-type": "application/json" };
  if (user) headers["x-solina-user"] = user;
  if (device) {
    headers.authorization = `Bearer ${device.token}`;
    headers["x-solina-device"] = device.id;
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function waitFor(fn, { timeout = 20000, interval = 250, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${label}`);
}

// ---------------------------------------------------------------------------

await rm("/tmp/solina-e2e", { recursive: true, force: true });
await mkdir(HOME, { recursive: true });
await mkdir(EXTRA, { recursive: true });
await writeFile(join(HOME, "notes.txt"), "سطر أول\nسطر تاني\nsecret-free\n", "utf8");
await writeFile(join(HOME, ".env"), "API_KEY=super-secret-value\n", "utf8");
await writeFile(join(EXTRA, "todo.txt"), "من المشروع\n", "utf8");

console.log("\n=== relay ===");
const relay = spawn(process.execPath, [join(root, "scripts/device-relay-dev/server.mjs"), "--port", String(PORT), "--public-url", BASE], {
  stdio: ["ignore", "pipe", "pipe"],
});
const relayLog = [];
relay.stdout.on("data", (d) => {
  const text = d.toString();
  relayLog.push(text);
  process.stdout.write(`  [relay] ${text}`);
});
relay.stderr.on("data", (d) => process.stdout.write(`  [relay:err] ${d}`));

await waitFor(async () => {
  try {
    const res = await fetch(`${BASE}/v1/health`);
    return res.ok;
  } catch {
    return false;
  }
}, { label: "relay health" });
check("relay is up", true);

console.log("\n=== bridge connects (as a second machine) ===");
const bridge = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", BASE, "--no-open", "--name", "E2E-PC", "--dir", EXTRA], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, HOME, SOLINA_RELAY: BASE },
});
let bridgeOut = "";
bridge.stdout.on("data", (d) => { bridgeOut += d.toString(); });
bridge.stderr.on("data", (d) => { bridgeOut += d.toString(); });

const code = await waitFor(() => {
  const m = bridgeOut.match(/الكود\s+([A-Z0-9]{4}-[A-Z0-9]{4})/);
  return m ? m[1] : null;
}, { label: "pairing code on the bridge window" });
check("bridge asked for a pairing code", Boolean(code), code);
console.log(`  pairing code: ${code}`);

const statusBefore = await api(`/v1/pair/status?code=${encodeURIComponent(code)}`);
check("page sees the machine waiting", statusBefore.data?.status === "pending", JSON.stringify(statusBefore.data));

const confirmed = await api("/v1/pair/confirm", { method: "POST", body: { code } });
check("pressing «اربط الجهاز ده» links the machine", confirmed.data?.status === "linked", JSON.stringify(confirmed.data));
const deviceId = confirmed.data?.device?.id;

await waitFor(() => bridgeOut.includes("الجهاز اتصل"), { label: "bridge connected" });
check("bridge is connected and holding the window", true);
check("machine shows online to the account", (await api("/v1/devices")).data.devices.some((d) => d.id === deviceId && d.online));

// The bridge's own token, read from its state file — the test acts as the machine where needed.
const state = JSON.parse(await (await import("node:fs/promises")).readFile(join(HOME, ".solina/bridge.json"), "utf8"));
const device = { id: state.device_id, token: state.device_token };

console.log("\n=== one real action, end to end ===");
const readJob = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "fs.read", args: { path: join(HOME, "notes.txt") } },
})).data.job;
const readDone = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${readJob.id}`);
  return ["done", "error", "denied"].includes(data.job.status) ? data.job : null;
}, { label: "read result" });
check("the file's contents came back to the server", readDone.result.output.includes("سطر تاني"), readDone.result.output.slice(0, 120));
console.log(`  → ${readDone.result.output.split("\n")[0]}`);
check("no approval was needed for a safe read", readJob.approval === "auto" && readDone.status === "done");

const extraJob = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "fs.list", args: { path: EXTRA } },
})).data.job;
const extraDone = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${extraJob.id}`);
  return data.job.status === "done" ? data.job : null;
}, { label: "list result" });
check("a second allowed folder is readable", extraDone.result.output.includes("todo.txt"));

console.log("\n=== a sensitive action stops and asks ===");
const runJob = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "shell.run", args: { command: "echo hello-from-the-machine" } },
})).data.job;
const waiting = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${runJob.id}`);
  return data.job.status === "waiting_approval" ? data.job : null;
}, { label: "approval request" });
check("the command is held, not run", waiting.status === "waiting_approval");
check("nothing ran yet", !waiting.result);
const pendingList = (await api("/v1/approvals")).data.approvals;
check("it is listed as a pending approval for the account", pendingList.some((a) => a.job_id === runJob.id));
const card = relayLog.join("").split("🔐").pop();
check("the chat got the exact command, not a summary of it", relayLog.join("").includes("echo hello-from-the-machine"));
console.log("  card the person sees:\n" + relayLog.join("").split("\n").filter((l) => /🔐|الأمر|لو مش عايز/.test(l)).map((l) => `    ${l}`).join("\n"));

const approved = await api(`/v1/approvals/${runJob.id}/decide`, { method: "POST", body: { decision: "approved" } });
check("the person's yes is accepted", approved.status === 200, JSON.stringify(approved.data));
const ran = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${runJob.id}`);
  return data.job.status === "done" ? data.job : null;
}, { label: "approved command result" });
check("the command ran only after the yes", ran.result.output.includes("hello-from-the-machine"), ran.result.output);

console.log("\n=== saying no means it does not run ===");
const deniedJob = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "shell.run", args: { command: "echo should-never-appear" } },
})).data.job;
await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${deniedJob.id}`);
  return data.job.status === "waiting_approval" ? data.job : null;
}, { label: "second approval request" });
await api(`/v1/approvals/${deniedJob.id}/decide`, { method: "POST", body: { decision: "denied" } });
const deniedResult = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${deniedJob.id}`);
  return data.job.status === "denied" ? data.job : null;
}, { label: "denied result" });
check("a refused command is closed as denied", deniedResult.status === "denied");
check("its output is empty", (deniedResult.result.output ?? "") === "");
await waitFor(() => bridgeOut.includes("مش هيتنفّذ"), { label: "bridge refusal line", timeout: 8000 }).catch(() => {});
check("the bridge said it will not run", bridgeOut.includes("مش هيتنفّذ"));

console.log("\n=== the machine's own rules ===");
const outside = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "fs.read", args: { path: "/etc/passwd" } },
})).data.job;
const outsideResult = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${outside.id}`);
  return ["done", "error", "denied", "blocked"].includes(data.job.status) ? data.job : null;
}, { label: "outside-roots result" });
// Refused at the decision layer, so the status is "blocked" and no approval card was ever sent:
// the bridge never asks a person about a folder it will never read.
check("a path outside the allowed folders is refused by the bridge",
  outsideResult.status === "blocked" && /برّه الأماكن/.test(String(outsideResult.result?.error ?? "")),
  JSON.stringify(outsideResult.result));

const secret = (await api("/v1/agent/run", {
  method: "POST",
  body: { device_id: deviceId, action: "fs.read", args: { path: join(HOME, ".env") } },
})).data.job;
const secretState = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${secret.id}`);
  return ["waiting_approval", "done", "error"].includes(data.job.status) ? data.job : null;
}, { label: "secret read state" });
check("a credentials file is not a safe read", secretState.status === "waiting_approval", secretState.status);
await api(`/v1/approvals/${secret.id}/decide`, { method: "POST", body: { decision: "denied" } });

const otherAccount = await api(`/v1/jobs/${runJob.id}`, { user: "someone-else" });
check("another account cannot read this job", otherAccount.status === 403, String(otherAccount.status));
const otherDecide = await api(`/v1/approvals/${deniedJob.id}/decide`, { method: "POST", user: "someone-else", body: { decision: "approved" } });
check("another account cannot approve on this machine", otherDecide.status === 403, String(otherDecide.status));

console.log("\n=== closing the window disconnects ===");
bridge.kill("SIGTERM");
await sleep(1200);
const afterClose = (await api("/v1/devices")).data.devices.find((d) => d.id === deviceId);
check("the machine reads offline after the window closes", afterClose && afterClose.online === false, JSON.stringify(afterClose));

relay.kill("SIGTERM");
console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed === 0 ? 0 : 1);
