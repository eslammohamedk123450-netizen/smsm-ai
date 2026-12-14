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
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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
    const mark = r.reportOnly ? (r.ok ? "PRESENT" : "ABSENT ") : (r.ok ? "PASS   " : "FAIL   ");
    console.log(`${mark} ${pad(r.id, 7)} ${r.name} — ${r.detail} (${r.ms}ms)`);
  }
  const failed = results.filter((r) => !r.ok && !r.reportOnly);
  console.log(failed.length ? `\n${failed.length} probe(s) failed` : "\nall probes passed");
}

process.exit(results.some((r) => !r.ok && !r.reportOnly) ? 1 : 0);
