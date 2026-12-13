// Live check: a real bridge process talking to the DEPLOYED relay and his real database.
//
//   node bridge/test/live.mjs
//
// A live check must never be able to write into a real person's chat: a card that cannot work
// looks exactly like a broken feature, and the person has no way to tell the difference. So this
// check seeds its device under an account with no telegram_links row, and the approval card it
// produces has nowhere to be delivered.
//
// It seeds one device row through the SQL endpoint (the machine half needs no user session),
// starts the bridge against the deployed function, and runs two jobs: a safe read that returns
// by itself, and a shell command that must wait for an approval before it runs. Everything it
// asserts is printed. It deletes its own rows at the end.

import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REF = "razvryvazmqvvqkzetuo";
const RELAY = `https://${REF}.supabase.co/functions/v1/device-relay`;
// The QA account, deliberately: this check posts a real approval card, and the relay sends it to
// whatever Telegram account the user has linked. Seeding it under the owner's account put a test
// card in his chat at 02:07 and left a button that answered "no such job" when he pressed it. An
// account with no telegram_links row gets the same card with nowhere to send it.
const USER_ID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const HOME = "/tmp/solina-live/home";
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
  if (!res.ok) throw new Error(`sql failed ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function waitFor(fn, { timeout = 40000, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(700);
  }
  throw new Error(`timed out waiting for ${label}`);
}

// ---------------------------------------------------------------------------

await rm("/tmp/solina-live", { recursive: true, force: true });
await mkdir(join(HOME, ".solina"), { recursive: true });
await writeFile(join(HOME, "notes.txt"), "ده ملف على الجهاز الحقيقي\nسطر تاني\n", "utf8");

const deviceId = randomUUID();
const token = randomBytes(32).toString("hex");
const tokenHash = createHash("sha256").update(token).digest("hex");

console.log(`\n=== seeding one device row in the live database ===`);
await sql(`
  insert into public.device_bridge_devices (id, user_id, name, platform, bridge_version, token_hash, last_seen_at)
  values ('${deviceId}', '${USER_ID}', 'LIVE-PC', 'linux test', '1.0.0', '${tokenHash}', now())
  on conflict (id) do update set token_hash = excluded.token_hash
`);
await writeFile(
  join(HOME, ".solina/bridge.json"),
  JSON.stringify({ relay: RELAY, device_id: deviceId, device_token: token, name: "LIVE-PC" }, null, 2),
  { mode: 0o600 },
);
check("device row exists in his project", (await sql(`select count(*)::int as n from public.device_bridge_devices where id = '${deviceId}'`))[0].n === 1);

console.log(`\n=== the bridge connects to the deployed relay ===`);
const bridge = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", RELAY, "--no-open", "--name", "LIVE-PC"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, HOME },
});
let out = "";
bridge.stdout.on("data", (d) => { out += d.toString(); });
bridge.stderr.on("data", (d) => { out += d.toString(); });

await waitFor(() => out.includes("الجهاز اتصل"), { label: "bridge connected to the live relay" });
check("bridge is connected over HTTPS to the deployed function", true);
const seen = await waitFor(async () => {
  const rows = await sql(`select last_seen_at from public.device_bridge_devices where id = '${deviceId}'`);
  return rows[0].last_seen_at;
}, { label: "heartbeat written to the database" });
check("its heartbeat reaches the real database", Boolean(seen), String(seen));

console.log(`\n=== a safe action runs through the live relay ===`);
const readId = randomUUID();
await sql(`
  insert into public.device_bridge_jobs (id, device_id, user_id, action, args, approval, status)
  values ('${readId}', '${deviceId}', '${USER_ID}', 'fs.read', '{"path":"${join(HOME, "notes.txt")}"}'::jsonb, 'auto', 'queued')
`);
const readDone = await waitFor(async () => {
  const rows = await sql(`select status, result from public.device_bridge_jobs where id = '${readId}'`);
  return ["done", "error", "expired"].includes(rows[0].status) ? rows[0] : null;
}, { label: "read result" });
check("the file's contents came back from the live backend", readDone.status === "done" && String(readDone.result?.output ?? "").includes("ملف على الجهاز"), JSON.stringify(readDone).slice(0, 200));
console.log(`  → ${String(readDone.result?.output ?? "").split("\n")[0]}`);

console.log(`\n=== a shell command waits for the approval ===`);
const runId = randomUUID();
await sql(`
  insert into public.device_bridge_jobs (id, device_id, user_id, action, args, approval, status)
  values ('${runId}', '${deviceId}', '${USER_ID}', 'shell.run', '{"command":"echo live-from-the-machine"}'::jsonb, 'auto', 'queued')
`);
const waiting = await waitFor(async () => {
  const rows = await sql(`select status, result from public.device_bridge_jobs where id = '${runId}'`);
  return rows[0].status === "waiting_approval" ? rows[0] : null;
}, { label: "approval request" });
check("the bridge asked before running it", waiting.status === "waiting_approval");
check("nothing ran yet", waiting.result === null);
await waitFor(() => out.includes("بعتّ طلب الموافقة"), { label: "bridge approval notice", timeout: 10000 }).catch(() => {});

await sql(`update public.device_bridge_jobs set decision = 'approved', decided_at = now() where id = '${runId}'`);
const ran = await waitFor(async () => {
  const rows = await sql(`select status, result from public.device_bridge_jobs where id = '${runId}'`);
  return rows[0].status === "done" ? rows[0] : null;
}, { label: "approved command result" });
check("it ran only after the yes, and the output is in the database", String(ran.result?.output ?? "").includes("live-from-the-machine"), JSON.stringify(ran.result).slice(0, 200));
console.log(`  → ${String(ran.result?.output ?? "").trim()}`);

console.log(`\n=== the machine's own rules hold on the live relay too ===`);
const outsideId = randomUUID();
await sql(`
  insert into public.device_bridge_jobs (id, device_id, user_id, action, args, approval, status)
  values ('${outsideId}', '${deviceId}', '${USER_ID}', 'fs.read', '{"path":"/etc/passwd"}'::jsonb, 'auto', 'queued')
`);
const refused = await waitFor(async () => {
  const rows = await sql(`select status, result from public.device_bridge_jobs where id = '${outsideId}'`);
  return ["error", "blocked", "done"].includes(rows[0].status) ? rows[0] : null;
}, { label: "outside-roots result" });
check("a path outside the allowed folders is refused by the bridge", refused.status === "error", JSON.stringify(refused.result).slice(0, 160));

bridge.kill("SIGTERM");
await sleep(1500);
const offline = await waitFor(async () => {
  const rows = await sql(`select disconnected_at from public.device_bridge_devices where id = '${deviceId}'`);
  return rows[0].disconnected_at;
}, { label: "disconnect written", timeout: 15000 });
check("closing the window marks the machine disconnected in the database", Boolean(offline));

console.log(`\n=== cleaning up the rows this check created ===`);
await sql(`delete from public.device_bridge_jobs where device_id = '${deviceId}'`);
await sql(`delete from public.device_bridge_devices where id = '${deviceId}'`);
check("test rows removed", (await sql(`select count(*)::int as n from public.device_bridge_devices where id = '${deviceId}'`))[0].n === 0);

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed === 0 ? 0 : 1);
