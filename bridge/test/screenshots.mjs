// Captures the two states of the pairing page for review: waiting, and linked.
// Run from the project root:  node test/screenshots.mjs

import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 8901;
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = "/tmp/solina-shots/home";
const OUT = join(root, "docs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await rm("/tmp/solina-shots", { recursive: true, force: true });
await mkdir(HOME, { recursive: true });
await mkdir(OUT, { recursive: true });

const relay = spawn(process.execPath, [join(root, "scripts/device-relay-dev/server.mjs"), "--port", String(PORT), "--public-url", BASE, "--quiet"], { stdio: "ignore" });
const bridge = spawn(process.execPath, [join(root, "bridge/solina-bridge.mjs"), "--relay", BASE, "--no-open", "--name", "OMAR-PC"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, HOME },
});
let out = "";
bridge.stdout.on("data", (d) => { out += d.toString(); });

let code = null;
for (let i = 0; i < 80 && !code; i += 1) {
  await sleep(200);
  const m = out.match(/الكود\s+([A-Z0-9]{4}-[A-Z0-9]{4})/);
  if (m) code = m[1];
}
if (!code) throw new Error("no pairing code");

async function shot(file, extra = []) {
  await new Promise((resolve) => {
    const chrome = spawn("google-chrome", [
      "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
      "--window-size=920,1180", "--virtual-time-budget=4000",
      `--screenshot=${file}`, ...extra, `${BASE}/connect?code=${encodeURIComponent(code)}`,
    ], { stdio: "ignore" });
    chrome.on("exit", resolve);
  });
  console.log(`saved ${file}`);
}

await shot(join(OUT, "connect-1-waiting.png"));
await fetch(`${BASE}/v1/pair/confirm`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-solina-user": "demo" },
  body: JSON.stringify({ code }),
});
await sleep(2500);
await shot(join(OUT, "connect-2-linked.png"));

// The bridge window, exactly as it prints.
console.log("\n--- bridge window ---\n" + out.split("\x1b[2J\x1b[H").pop());

bridge.kill("SIGTERM");
relay.kill("SIGTERM");
