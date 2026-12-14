#!/usr/bin/env node
// Program-office sweep. Runs the probes the program file declares, against the live surfaces,
// and prints one line per probe. Exit code 1 if any probe that belongs to a VERIFIED item fails.
//
//   node scripts/program/probe.mjs            # all probes
//   node scripts/program/probe.mjs --json     # machine-readable
//
// Nothing here trusts a lane's report: every probe is an outside observation of the live thing.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HOME = process.env.HOME ?? "";
const TOKENS = {
  github: join(HOME, ".vault/github-personal-access-token-instinct-push-repo-scope-e0d685/password"),
  telegram: join(HOME, ".vault/smsm-ai-telegram-bot-token-33996f/password"),
  supabase: join(HOME, ".vault/supabase-personal-access-token-instinct-auth-config-f62038/password"),
};
const PROJECT = "razvryvazmqvvqkzetuo";
const FUNCTIONS = `https://${PROJECT}.supabase.co/functions/v1`;

async function token(kind) {
  try { return (await readFile(TOKENS[kind], "utf8")).trim(); } catch { return ""; }
}

function run(command, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd });
    let text = "";
    const collect = (chunk) => { text += chunk.toString(); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const kill = setTimeout(() => { child.kill("SIGKILL"); resolve({ text, timedOut: true }); }, timeoutMs);
    child.on("exit", (code) => { clearTimeout(kill); resolve({ text, code }); });
  });
}

const SITE = "https://solina.suly.cloud";
const RAW = "https://raw.githubusercontent.com/eslammohamedk123450-netizen/smsm-ai/release/v1/bridge";
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function status(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    const body = opts.read ? await res.text() : "";
    return { ok: res.ok, status: res.status, size: Number(res.headers.get("content-length") ?? body.length ?? 0), body };
  } catch (error) {
    return { ok: false, status: 0, size: 0, error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

const PAGES = [
  "/", "/company/", "/skills/", "/tasks/", "/work/", "/worklog/", "/account/", "/people/",
  "/invites/", "/vault/", "/memory/", "/goals/", "/connect/", "/connections/", "/contributions/",
  "/corner/", "/learn/",
];

const probes = [
  {
    id: "A9",
    name: "every site page is served",
    async run() {
      const bad = [];
      for (const path of PAGES) {
        const r = await status(SITE + path, { timeout: 15000 });
        const floor = path === "/vault/" ? 200 : 5000; // /vault/ is a forwarder by design
        if (!r.ok || r.size < floor) bad.push(`${path} ${r.status} ${r.size}B`);
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(", ") : `${PAGES.length} pages served` };
    },
  },
  {
    id: "B1",
    name: "the installers' files and runtimes resolve",
    async run() {
      const targets = [
        `${SITE}/connect/download/solina-setup.bat`,
        `${SITE}/connect/download/solina-setup.sh`,
        "https://nodejs.org/dist/v26.15.0/node-v26.15.0-win-x64.zip",
        "https://nodejs.org/dist/v26.15.0/node-v26.15.0-darwin-arm64.tar.gz",
        "https://nodejs.org/dist/v26.15.0/node-v26.15.0-linux-x64.tar.gz",
        `${RAW}/solina-bridge.mjs`,
        `${RAW}/lib/exec.mjs`,
        `${RAW}/policy.json`,
      ];
      const bad = [];
      for (const url of targets) {
        const r = await status(url);
        if (!r.ok) bad.push(`${url} ${r.status}${r.error ? " " + r.error : ""}`);
      }
      return { ok: bad.length === 0, detail: bad.length ? bad.join(", ") : `${targets.length} files resolve` };
    },
  },
  {
    id: "B1-run",
    name: "the bridge starts and reaches the relay",
    async run() {
      const output = await new Promise((resolve) => {
        const child = spawn(process.execPath, [join(REPO, "bridge", "solina-bridge.mjs")], { cwd: REPO });
        let text = "";
        const collect = (chunk) => { text += chunk.toString(); };
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        const kill = setTimeout(() => { child.kill("SIGKILL"); resolve(text); }, 30000);
        child.on("exit", () => { clearTimeout(kill); resolve(text); });
      });
      const code = output.match(/[A-Z0-9]{4}-[A-Z0-9]{4}/)?.[0];
      const page = output.includes("/connect?code=");
      return {
        ok: Boolean(code && page),
        detail: code ? `pairing code ${code} offered at ${SITE}/connect` : output.slice(-300).replace(/\s+/g, " "),
      };
    },
  },
  {
    id: "E1",
    name: "the company code and its page exist",
    async run() {
      const files = [
        "supabase/functions/company/index.ts",
        "supabase/functions/_shared/company/run.ts",
        "supabase/migrations/20261214011000_virtual_company_review_line.sql",
      ];
      const missing = files.filter((file) => !existsSync(join(REPO, file)));
      const page = await status(`${SITE}/company/`, { timeout: 15000 });
      const ok = missing.length === 0 && page.ok;
      return { ok, detail: ok ? "company code present, page served" : `${missing.join(", ")} ${page.status}` };
    },
  },
  {
    id: "B2",
    name: "a desktop app exists in the repo (report only)",
    async run() {
      const markers = ["electron-builder.json", "electron-builder.yml", "src-tauri/tauri.conf.json", "apps/desktop/package.json"];
      const found = markers.filter((file) => existsSync(join(REPO, file)));
      return { ok: found.length > 0, detail: found.length ? found.join(", ") : "no desktop packaging in the repo", reportOnly: true };
    },
  },
  {
    id: "A1",
    name: "the Telegram door is alive and wired",
    async run() {
      const bot = await token("telegram");
      if (!bot) return { ok: false, skip: true, detail: "no bot token available to this office" };
      const me = await (await fetch(`https://api.telegram.org/bot${bot}/getMe`)).json().catch(() => ({}));
      const hook = await (await fetch(`https://api.telegram.org/bot${bot}/getWebhookInfo`)).json().catch(() => ({}));
      const ok = me?.ok === true && Boolean(hook?.result?.url) && !hook?.result?.last_error_message;
      return {
        ok,
        detail: ok
          ? `@${me.result.username} alive, webhook ${hook.result.pending_update_count} pending, no last error`
          : JSON.stringify({ me, hook }).slice(0, 300),
      };
    },
  },
  {
    id: "A3",
    name: "the skills catalog answers, and how much of it is usable",
    async run() {
      const res = await fetch(`${FUNCTIONS}/skills-catalog`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok) return { ok: false, detail: `catalog answered ${res.status}` };
      const data = await res.json();
      const total = data.families.reduce((n, f) => n + f.total, 0);
      const available = data.families.reduce((n, f) => n + f.available, 0);
      const WATCHED = ["gmail", "github", "research", "calendar", "drive", "supabase", "cloudflare"];
      const per = WATCHED.map((key) => {
        const family = data.families.find((f) => f.key === key);
        return family ? `${key} ${family.available}/${family.total}` : `${key} ?`;
      });
      return {
        ok: available > 0,
        detail: `${data.families.length} families, ${total} skills, catalog says ${available} available (the catalog under-counts connected accounts - H9) | ${per.join(", ")}`,
      };
    },
  },
  {
    id: "E1-deploy",
    name: "every deployed function is ACTIVE",
    async run() {
      const pat = await token("supabase");
      if (!pat) return { ok: false, skip: true, detail: "no management token available to this office" };
      const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/functions`, {
        headers: { Authorization: `Bearer ${pat}` },
      });
      if (!res.ok) return { ok: false, detail: `management API ${res.status}` };
      const list = await res.json();
      const down = list.filter((fn) => fn.status !== "ACTIVE").map((fn) => `${fn.slug}:${fn.status}`);
      const router = list.find((fn) => fn.slug === "ai-router");
      return {
        ok: down.length === 0,
        detail: down.length ? down.join(", ") : `${list.length} functions ACTIVE, ai-router v${router?.version}`,
      };
    },
  },
  {
    id: "deploy",
    name: "the publish pipeline on release/v1 (report only)",
    async run() {
      const gh = await token("github");
      if (!gh) return { ok: false, skip: true, reportOnly: true, detail: "no GitHub token available to this office" };
      const res = await fetch("https://api.github.com/repos/eslammohamedk123450-netizen/smsm-ai/actions/runs?branch=release/v1&per_page=1", {
        headers: { Authorization: `Bearer ${gh}`, Accept: "application/vnd.github+json" },
      });
      if (!res.ok) return { ok: false, reportOnly: true, detail: `Actions API ${res.status}` };
      const run = (await res.json()).workflow_runs?.[0];
      if (!run) return { ok: false, reportOnly: true, detail: "no runs" };
      const green = run.conclusion === "success";
      return {
        ok: green,
        reportOnly: true,
        detail: `${green ? "GREEN" : "RED"} - ${run.name} ${run.conclusion} on ${run.head_sha.slice(0, 7)} at ${run.created_at}`,
      };
    },
  },
  {
    id: "C1-policy",
    name: "the bridge asks before it changes anything, and refuses outside its folders",
    async run() {
      const { classify, loadPolicy, DEFAULT_POLICY, execute } = await import(join(REPO, "bridge", "lib", "exec.mjs"));
      const policy = loadPolicy(DEFAULT_POLICY);
      const HOME_DIR = process.env.HOME ?? "/home/sandbox";
      const expect = [
        ["shell.run", { command: "ls" }, "approval"],
        ["fs.write", { path: `${HOME_DIR}/x.txt`, content: "x" }, "approval"],
        ["fs.read", { path: `${HOME_DIR}/.env` }, "approval"],
        ["fs.read", { path: `${HOME_DIR}/notes.txt` }, "auto"],
        // the defect this office found at 04:09, fixed the same night: an out-of-root read is refused
        // by classify itself, not only by execute.
        ["fs.read", { path: "/etc/passwd" }, "refuse"],
      ];
      const wrong = [];
      for (const [action, args, want] of expect) {
        const got = (await classify(action, args, policy)).decision;
        if (got !== want) wrong.push(`${action} ${args.path ?? args.command}: ${got} not ${want}`);
      }
      const outside = await execute("fs.read", { path: "/etc/passwd" }, policy);
      if (outside?.status !== "error") wrong.push("a read outside the allowed folders was not refused");
      const classifiedOutside = (await classify("fs.read", { path: "/etc/passwd" }, policy)).decision;
      return {
        ok: wrong.length === 0,
        detail: wrong.length
          ? wrong.join("; ")
          : `approval rules hold; an out-of-root read is refused by classify itself (${classifiedOutside}) and by execute`,
      };
    },
  },
  {
    id: "C1-tests",
    name: "the bridge's own tests still pass",
    async run() {
      const { text, code } = await run(
        process.execPath,
        ["--test", "test/approval-expiry.test.mjs", "test/pair-name.test.mjs"],
        join(REPO, "bridge"),
        120000,
      );
      const pass = text.match(/# pass (\d+)/)?.[1];
      const fail = text.match(/# fail (\d+)/)?.[1];
      return { ok: code === 0, detail: `pass ${pass ?? "?"}, fail ${fail ?? "?"}` };
    },
  },
];

const results = [];
for (const probe of probes) {
  const started = Date.now();
  let result;
  try {
    result = await probe.run();
  } catch (error) {
    result = { ok: false, detail: String(error?.message ?? error) };
  }
  results.push({ id: probe.id, name: probe.name, ms: Date.now() - started, ...result });
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
} else {
  const pad = (value, width) => String(value).padEnd(width);
  console.log(`sweep ${new Date().toISOString()}`);
  for (const r of results) {
    const mark = r.skip ? "SKIP   " : r.reportOnly ? (r.ok ? "PRESENT" : "ABSENT ") : (r.ok ? "PASS   " : "FAIL   ");
    console.log(`${mark} ${pad(r.id, 7)} ${r.name} — ${r.detail} (${r.ms}ms)`);
  }
  const failed = results.filter((r) => !r.ok && !r.reportOnly && !r.skip);
  console.log(failed.length ? `\n${failed.length} probe(s) failed` : "\nall probes passed");
}

process.exit(results.some((r) => !r.ok && !r.reportOnly && !r.skip) ? 1 : 0);
