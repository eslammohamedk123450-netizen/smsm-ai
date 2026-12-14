#!/usr/bin/env node
// Solina bridge — the small program you download to let Solina work on this computer.
//
//   node solina-bridge.mjs                       connect this computer (default relay)
//   node solina-bridge.mjs --relay http://127.0.0.1:8787
//   node solina-bridge.mjs --dir ~/Projects      allow one more folder
//   node solina-bridge.mjs --reset               forget this computer and pair again
//
// What it does, in order: asks the relay for a one-time code, opens the pairing page in the
// browser, waits for you to press «اربط الجهاز ده», then stays in this window and takes jobs.
// Closing the window (Ctrl+C or the X) disconnects the computer.
//
// It never approves anything itself. Anything that changes the machine is put to you in the
// chat, and only your answer lets it run.

import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classify, describe, execute, loadPolicy, DEFAULT_POLICY } from "./lib/exec.mjs";

const VERSION = "1.0.0";
const here = dirname(fileURLToPath(import.meta.url));
const STATE_DIR = join(os.homedir(), ".solina");
const STATE_FILE = join(STATE_DIR, "bridge.json");

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------

function argValue(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function argList(name) {
  const out = [];
  process.argv.forEach((value, i) => {
    if (value === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]);
  });
  return out;
}

const RELAY = (argValue("relay", process.env.SOLINA_RELAY ?? "https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/device-relay")).replace(/\/+$/, "");
const DEVICE_NAME = argValue("name", os.hostname());
const NO_BROWSER = process.argv.includes("--no-open");
// A renewal is a pairing row on the account, so the pairing loop spends a budget instead of
// renewing for as long as the window is open. Both are overridable so a test can shorten them.
const MAX_RENEWALS = Number(process.env.SOLINA_PAIR_RENEWALS ?? 3);
const MAX_SILENCE = Number(process.env.SOLINA_PAIR_SILENCE ?? 60);
const RESET = process.argv.includes("--reset");
const EXTRA_DIRS = argList("dir");
const COLOR = process.stdout.isTTY;

// ---------------------------------------------------------------------------
// the window
// ---------------------------------------------------------------------------

const ui = {
  state: "starting", // starting | pairing | connected | waiting | retrying | stopped | closed
  code: "",
  pairUrl: "",
  device: null,
  events: [],
  lastJob: "",
  waitingFor: "",
  since: "",
  relayOk: true,
};

function paint(line) {
  ui.events.push(line);
  if (ui.events.length > 7) ui.events.shift();
  render();
}

function render() {
  const title = "سولينا · ربط الجهاز";
  const rule = "─".repeat(Math.max(46, title.length + 4));
  const stateLine = {
    starting: "بيفتح…",
    pairing: "مستني موافقتك على الربط في المتصفح",
    connected: "متصل ✓",
    waiting: "متصل · مستني موافقتك في الشات",
    retrying: "الاتصال اتقطع · بحاول تاني",
    stopped: "وقفت · اقفل النافذة وافتحها تاني",
    closed: "اتفصل",
  }[ui.state] ?? ui.state;

  const lines = [
    rule,
    `  ${title}   ${COLOR ? "\x1b[2m" : ""}v${VERSION}${COLOR ? "\x1b[0m" : ""}`,
    `  ${stateLine}`,
    rule,
  ];
  if (ui.device) lines.push(`  الجهاز    ${ui.device.name} · ${ui.device.platform || os.platform()}`);
  if (ui.state === "pairing") {
    lines.push(`  الكود      ${ui.code}`);
    lines.push(`  الصفحة     ${ui.pairUrl}`);
  }
  if (ui.since) lines.push(`  متصل من   ${ui.since}`);
  if (ui.waitingFor) lines.push(`  مستني      ${ui.waitingFor}`);
  if (ui.events.length) {
    lines.push(rule);
    for (const event of ui.events) lines.push(`  ${event}`);
  }
  lines.push(rule);
  lines.push("  سيب النافذة دي مفتوحة. اقفلها = الجهاز بيتفصل.");
  lines.push("");

  if (COLOR) process.stdout.write("\x1b[2J\x1b[H");
  process.stdout.write(lines.join("\n") + "\n");
}

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

async function readState() {
  try {
    return JSON.parse(await readFile(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}
async function writeState(state) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  try { await chmod(STATE_FILE, 0o600); } catch { /* windows */ }
}

async function loadBridgePolicy() {
  let raw = { ...DEFAULT_POLICY };
  for (const path of [join(here, "policy.json"), join(STATE_DIR, "policy.json")]) {
    if (!existsSync(path)) continue;
    try {
      raw = { ...raw, ...JSON.parse(await readFile(path, "utf8")) };
    } catch (error) {
      paint(`⚠ إعدادات ${path} مش مقروءة: ${error.message}`);
    }
  }
  return loadPolicy(raw, { extraRoots: EXTRA_DIRS });
}

// ---------------------------------------------------------------------------
// http
// ---------------------------------------------------------------------------

async function call(path, { method = "POST", body, token, timeoutMs = 40_000 } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${RELAY}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const error = new Error(data?.message || `HTTP ${res.status}`);
    error.status = res.status;
    error.code = data?.error;
    throw error;
  }
  return data;
}

// ---------------------------------------------------------------------------
// pairing
// ---------------------------------------------------------------------------

function openBrowser(url) {
  if (NO_BROWSER) return;
  try {
    const [cmd, args] =
      process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin" ? ["open", [url]]
          : ["xdg-open", [url]];
    spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
  } catch { /* the URL is on screen anyway */ }
}

async function pairOnce() {
  ui.state = "pairing";
  const started = await call("/v1/pair/start", {
    body: { device_name: DEVICE_NAME, platform: `${os.platform()} ${os.release()}`, bridge_version: VERSION },
  });
  ui.code = started.code;
  ui.pairUrl = started.pair_url;
  render();
  openBrowser(started.pair_url);

  const deadline = Date.now() + (started.expires_in ?? 600) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const polled = await call("/v1/pair/poll", { body: { code: started.code, secret: started.secret } }).catch(() => null);
    if (!polled) continue;
    if (polled.status === "linked") {
      const state = { relay: RELAY, device_id: polled.device_id, device_token: polled.device_token, name: DEVICE_NAME };
      await writeState(state);
      return state;
    }
    if (polled.status === "expired") return null;
  }
  return null;
}

// The code lives ten minutes. A first install can easily take longer than that: a 45 MB download,
// a warning from Windows, then signing in to the site. The window used to give up and close at
// that point, which looked exactly like the program not working. Now it asks for a new code and
// stays open, so a slow first run still ends with the machine connected.
// Three renewals is about forty minutes of window, which covers a slow first install (a 45 MB
// download, a Windows warning, then signing in) with room to spare, and leaves at most four
// pairing rows on the account. A relay that does not answer writes no rows, so it gets five
// minutes before the same line. Running out is not a crash: the window stays open and says it
// can be closed and reopened, because exiting is the thing that looked broken.
async function pair() {
  let renewals = 0;
  let silence = 0;
  // A pending promise does not keep node alive: with nothing else queued it exits, and an exiting
  // window is exactly the thing that looked like a crash. One idle timer holds the window open.
  const giveUp = (line) => {
    ui.state = "stopped";
    paint(line);
    setInterval(() => {}, 1 << 30);
    return new Promise(() => {});
  };
  for (;;) {
    try {
      const state = await pairOnce();
      silence = 0;
      if (state) return state;
      renewals += 1;
      if (renewals > MAX_RENEWALS) {
        return giveUp(`الكود خلص ${MAX_RENEWALS + 1} مرات من غير ربط — اقفل النافذة وافتحها تاني عشان تبدأ من جديد`);
      }
      paint(`الكود ${ui.code} انتهى قبل الربط — بجيب كود جديد (${renewals}/${MAX_RENEWALS})`);
    } catch (error) {
      silence += 1;
      if (silence > MAX_SILENCE) {
        return giveUp(`السيرفر مش بيرد (${error.message}) — اقفل النافذة وافتحها تاني لما النت يرجع`);
      }
      paint(`مش عارف أوصل بالسيرفر (${error.message}) — بحاول تاني (${silence}/${MAX_SILENCE})`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

// ---------------------------------------------------------------------------
// jobs
// ---------------------------------------------------------------------------

async function handleJob(state, policy, job) {
  const description = describe(job.action, job.args, policy);
  const verdict = await classify(job.action, job.args, policy, job.approval);
  paint(`← ${description.title}${description.command ? `: ${description.command}` : ""}`);

  if (verdict.decision === "refuse") {
    paint(`✕ اترفض: ${verdict.reason}`);
    await call(`/v1/jobs/${job.id}/result`, {
      token: state.device_token,
      body: { device_id: state.device_id, status: "blocked", output: "", error: verdict.reason },
    });
    return;
  }

  if (verdict.decision === "approval") {
    ui.state = "waiting";
    ui.waitingFor = description.command || description.title;
    render();
    const asked = await call(`/v1/jobs/${job.id}/approval-request`, {
      token: state.device_token,
      body: { device_id: state.device_id, summary: description, reason: verdict.reason },
    }).catch((error) => ({ status: "error", message: error.message }));

    if (asked?.status === "error") {
      paint(`✕ مقدرتش أطلب الموافقة: ${asked.message}`);
      await call(`/v1/jobs/${job.id}/result`, {
        token: state.device_token,
        body: { device_id: state.device_id, status: "error", output: "", error: asked.message },
      });
      ui.state = "connected";
      ui.waitingFor = "";
      render();
      return;
    }

    paint("⏳ بعتّ طلب الموافقة على الشات");
    let decision = "pending";
    while (decision === "pending") {
      await new Promise((r) => setTimeout(r, 1500));
      const answer = await call(`/v1/jobs/${job.id}/decision`, {
        token: state.device_token,
        body: { device_id: state.device_id },
      }).catch(() => ({ decision: "pending" }));
      decision = answer?.decision ?? "pending";
    }

    if (decision !== "approved") {
      const why = decision === "expired" ? "الموافقة انتهت صلاحيتها" : "انت قلت لأ";
      paint(`✕ ${why} — مش هيتنفّذ`);
      await call(`/v1/jobs/${job.id}/result`, {
        token: state.device_token,
        body: { device_id: state.device_id, status: "denied", output: "", error: why },
      });
      ui.state = "connected";
      ui.waitingFor = "";
      render();
      return;
    }
    paint("✓ وافقت — بنفّذ");
    ui.state = "connected";
    ui.waitingFor = "";
    render();
  }

  const result = await execute(job.action, job.args, policy);
  await call(`/v1/jobs/${job.id}/result`, {
    token: state.device_token,
    body: { device_id: state.device_id, ...result },
  });
  const summary = result.status === "ok" ? "تمام" : `فشل: ${result.error}`;
  paint(`✓ ${description.title} · ${summary}`);
  ui.lastJob = `${description.title} · ${summary}`;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

let running = true;

async function main() {
  render();
  const policy = await loadBridgePolicy();
  paint(`الأماكن المسموح بيها: ${policy.roots.join(" · ")}`);

  let state = RESET ? null : await readState();
  if (state && state.relay !== RELAY) state = null;

  if (!state) {
    state = await pair();
  }

  ui.state = "connected";
  ui.device = { name: state.name || DEVICE_NAME, platform: `${os.platform()} ${os.release()}` };
  ui.since = new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  paint("الجهاز اتصل ✓");

  const heartbeat = setInterval(async () => {
    try {
      await call("/v1/device/heartbeat", {
        token: state.device_token,
        body: { device_id: state.device_id, bridge_version: VERSION },
        timeoutMs: 10_000,
      });
      if (ui.state === "retrying") { ui.state = "connected"; render(); }
    } catch (error) {
      if (error.status === 401) {
        // The server forgot this device (revoked, or the database was reset). Pair again.
        paint("الجهاز بقى مش معروف عند السيرفر — بنربط من جديد");
        await writeState({ relay: RELAY });
        state = await pair();
        ui.state = "connected";
        render();
        return;
      }
      if (ui.state !== "waiting") { ui.state = "retrying"; render(); }
    }
  }, 20_000);

  const shutdown = async (reason) => {
    if (!running) return;
    running = false;
    clearInterval(heartbeat);
    ui.state = "closed";
    paint(`بنفصل… (${reason})`);
    await call("/v1/device/disconnect", {
      token: state.device_token,
      body: { device_id: state.device_id },
      timeoutMs: 5000,
    }).catch(() => {});
    if (COLOR) process.stdout.write("\x1b[2J\x1b[H");
    console.log("الجهاز اتفصل. تقدر تقفل النافذة.");
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("Ctrl+C"));
  process.on("SIGTERM", () => shutdown("إغلاق"));

  while (running) {
    let job = null;
    try {
      const answer = await call("/v1/jobs/next", {
        token: state.device_token,
        body: { device_id: state.device_id, wait_seconds: 20 },
        timeoutMs: 35_000,
      });
      job = answer?.job ?? null;
      if (ui.state === "retrying") { ui.state = "connected"; render(); }
    } catch (error) {
      if (error.status === 401) { await writeState({ relay: RELAY }); state = await pair(); continue; }
      ui.state = "retrying";
      render();
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    if (!job) continue;
    try {
      await handleJob(state, policy, job);
    } catch (error) {
      paint(`✕ حصلت مشكلة في الطلب: ${error.message}`);
    }
  }
}

main().catch(async (error) => {
  if (COLOR) process.stdout.write("\x1b[2J\x1b[H");
  console.error(`مقدرتش أكمل: ${error.message}`);
  console.error(`السيرفر: ${RELAY}`);
  process.exit(1);
});
