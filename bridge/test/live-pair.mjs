// Live check of the person's half: a real user session pairs a machine through the deployed
// relay, then drives it.
//
//   SOLINA_JWT_FILE=/tmp/user.jwt SOLINA_PAT_FILE=... node bridge/test/live-pair.mjs
//
// The JWT is a signed-in account's access token — the same thing the pairing page and the app
// send. The bridge here is the real program, started fresh so it has to pair from scratch.

import { spawn } from "node:child_process";
import { mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REF = "razvryvazmqvvqkzetuo";
const RELAY = `https://${REF}.supabase.co/functions/v1/device-relay`;
const HOME = "/tmp/solina-pair/home";
const JWT = (await readFile(process.env.SOLINA_JWT_FILE, "utf8")).trim();
const PAT = (await readFile(process.env.SOLINA_PAT_FILE, "utf8")).trim();

let passed = 0;
let failed = 0;
const check = (name, ok, extra = "") => {
  if (ok) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${PAT}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`sql failed ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`${RELAY}${path}`, {
    method,
    headers: { "content-type": "application/json", Authorization: `Bearer ${JWT}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function waitFor(fn, { timeout = 30000, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${label}`);
}

// ---------------------------------------------------------------------------

await rm("/tmp/solina-pair", { recursive: true, force: true });
await mkdir(join(HOME, ".solina"), { recursive: true });
await writeFile(join(HOME, "note.txt"), "ملف على الجهاز ده\n", "utf8");

console.log("\n=== the bridge asks for a code, as a person would see it ===");
const bridge = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", RELAY, "--no-open", "--name", "PAIR-PC"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, HOME },
});
let out = "";
bridge.stdout.on("data", (d) => { out += d.toString(); });
bridge.stderr.on("data", (d) => { out += d.toString(); });

const code = await waitFor(() => {
  const m = out.match(/الكود\s+([A-Z0-9]{4}-[A-Z0-9]{4})/);
  return m ? m[1] : null;
}, { label: "pairing code" });
check("the program shows a one-time code", Boolean(code), code);
const pairUrl = (out.match(/الصفحة\s+(\S+)/) ?? [])[1];
console.log(`  code ${code}`);
console.log(`  page ${pairUrl}`);

const status = await api(`/v1/pair/status?code=${encodeURIComponent(code)}`);
check("the page sees the machine waiting, with its name", status.data?.status === "pending" && status.data?.device_name === "PAIR-PC", JSON.stringify(status.data));

console.log("\n=== a signed-in account presses the button ===");
const confirmed = await api("/v1/pair/confirm", { method: "POST", body: { code } });
check("the machine is linked to the account", confirmed.data?.status === "linked", JSON.stringify(confirmed.data));
const deviceId = confirmed.data?.device?.id;

await waitFor(() => out.includes("الجهاز اتصل"), { label: "bridge connected after pairing" });
check("the program collects its token and connects", true);

const devices = await api("/v1/devices");
check("the account sees its machine online", devices.data?.devices?.some((d) => d.id === deviceId && d.online), JSON.stringify(devices.data).slice(0, 200));

console.log("\n=== the agent runs something on it ===");
const read = await api("/v1/agent/run", { method: "POST", body: { device_id: deviceId, action: "fs.read", args: { path: join(HOME, "note.txt") } } });
if (!read.data?.job) {
  console.log("  agent/run failed:", read.status, JSON.stringify(read.data));
}
const readDone = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${read.data.job.id}`);
  return ["done", "error"].includes(data?.job?.status) ? data.job : null;
}, { label: "read result" });
check("a file on that machine comes back", String(readDone.result?.output ?? "").includes("ملف على الجهاز"), JSON.stringify(readDone.result).slice(0, 160));

console.log("\n=== a sensitive action waits for the person ===");
const run = await api("/v1/agent/run", { method: "POST", body: { device_id: deviceId, action: "shell.run", args: { command: "echo paired-and-approved" } } });
if (!run.data?.job) {
  console.log("  agent/run failed:", run.status, JSON.stringify(run.data));
}
const waiting = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${run.data.job.id}`);
  return data?.job?.status === "waiting_approval" ? data.job : null;
}, { label: "approval request" });
check("the command is held", waiting.status === "waiting_approval");
const approvals = await api("/v1/approvals");
check("it shows up as waiting on the account", approvals.data?.approvals?.some((a) => a.job_id === run.data.job.id), JSON.stringify(approvals.data).slice(0, 200));
const decided = await api(`/v1/approvals/${run.data.job.id}/decide`, { method: "POST", body: { decision: "approved" } });
check("the account's yes is accepted", decided.status === 200, JSON.stringify(decided.data));
const ran = await waitFor(async () => {
  const { data } = await api(`/v1/jobs/${run.data.job.id}`);
  return data?.job?.status === "done" ? data.job : null;
}, { label: "approved result" });
check("it ran only after the yes", String(ran.result?.output ?? "").includes("paired-and-approved"), JSON.stringify(ran.result).slice(0, 160));

console.log("\n=== and another account cannot touch it ===");
const anonymous = await fetch(`${RELAY}/v1/devices`);
check("no session, no device list", anonymous.status === 401, String(anonymous.status));

bridge.kill("SIGTERM");
await sleep(1200);

console.log("\n=== cleaning up ===");
await sql(`delete from public.device_bridge_jobs where device_id = '${deviceId}'`);
await sql(`delete from public.device_bridge_devices where id = '${deviceId}'`);
check("test rows removed", (await sql(`select count(*)::int as n from public.device_bridge_devices where id = '${deviceId}'`))[0].n === 0);

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed === 0 ? 0 : 1);
