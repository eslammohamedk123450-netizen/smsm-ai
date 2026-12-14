// What the bridge will actually do on the machine, and what it refuses to do without a person.
//
// Two rules hold here and nowhere else:
//   1. This file decides. The server can raise an action to "needs approval"; it can never lower it.
//   2. Every path is resolved through realpath and must land inside an allowed root, so a symlink
//      cannot walk the bridge out of the folder the person allowed.

import { spawn } from "node:child_process";
import { readFile, readdir, stat, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, isAbsolute, join, relative, resolve, basename } from "node:path";

export const DEFAULT_POLICY = {
  version: 1,
  roots: ["~"],
  max_read_bytes: 64 * 1024,
  max_output_bytes: 64 * 1024,
  auto: ["sys.info", "fs.list", "fs.read"],
  approval: ["shell.run", "fs.write"],
  deny: [],
  shell_timeout_ms: 60_000,
};

// Files that hold credentials. Reading one is not a "safe read" whatever folder it is in.
const SECRET_NAMES = [
  /^\.env(\.|$)/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p12|pfx)$/i,
  /^\.git-credentials$/i,
  /^\.netrc$/i,
  /^credentials(\.json)?$/i,
  /^\.npmrc$/i,
  /^\.pgpass$/i,
];
const SECRET_DIRS = [".ssh", ".aws", ".gnupg", ".solina", ".config/gcloud"];

export function expandRoot(root, home = os.homedir()) {
  if (root === "~") return home;
  if (root.startsWith("~/")) return join(home, root.slice(2));
  return isAbsolute(root) ? root : resolve(home, root);
}

export function loadPolicy(raw = {}, { home = os.homedir(), extraRoots = [] } = {}) {
  const policy = { ...DEFAULT_POLICY, ...raw };
  const roots = [...(policy.roots ?? ["~"]), ...extraRoots].map((r) => expandRoot(r, home));
  return {
    ...policy,
    roots,
    max_read_bytes: Number(policy.max_read_bytes) || DEFAULT_POLICY.max_read_bytes,
    max_output_bytes: Number(policy.max_output_bytes) || DEFAULT_POLICY.max_output_bytes,
    shell_timeout_ms: Number(policy.shell_timeout_ms) || DEFAULT_POLICY.shell_timeout_ms,
    auto: Array.isArray(policy.auto) ? policy.auto : DEFAULT_POLICY.auto,
    approval: Array.isArray(policy.approval) ? policy.approval : DEFAULT_POLICY.approval,
    deny: Array.isArray(policy.deny) ? policy.deny : [],
  };
}

function isInside(child, parent) {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Resolve a path the machine is allowed to touch, or explain why it is not. */
async function safePath(target, policy, { mustExist = true } = {}) {
  if (typeof target !== "string" || !target.trim()) throw new Error("مفيش مسار في الطلب");
  const expanded = expandRoot(target.trim(), os.homedir());
  let real;
  try {
    real = mustExist ? await realpath(expanded) : await realpath(dirname(expanded)).then((d) => join(d, basename(expanded)));
  } catch {
    const missing = new Error(mustExist ? `مفيش حاجة بالمسار ده: ${expanded}` : `مش لاقي المكان: ${expanded}`);
    missing.code = "missing";
    throw missing;
  }
  const inside = policy.roots.some((root) => isInside(real, root));
  if (!inside) {
    const outside = new Error(`المسار ده برّه الأماكن المسموح بيها: ${real}`);
    outside.code = "outside_roots";
    throw outside;
  }
  return real;
}

function looksSecret(path) {
  const name = basename(path);
  if (SECRET_NAMES.some((re) => re.test(name))) return true;
  const normalized = path.split("\\").join("/");
  return SECRET_DIRS.some((dir) => normalized.includes(`/${dir}/`) || normalized.endsWith(`/${dir}`));
}

/** The path an action would touch, if it touches one. */
function pathOf(action, args) {
  if (action === "fs.read" || action === "fs.list" || action === "fs.write") return args?.path;
  if (action === "shell.run" && args?.cwd) return args.cwd;
  return undefined;
}

/**
 * auto      run it now
 * approval  stop and ask the person in the chat
 * refuse    never, and say why
 *
 * Async because a path is resolved here the same way execute resolves it. A decision that says
 * "no need to ask" about a folder the bridge will never read is a wrong answer to the only
 * question this function exists to answer, even when execute would refuse afterwards.
 */
export async function classify(action, args, policy, serverApproval) {
  if (policy.deny.includes(action)) return { decision: "refuse", reason: "العملية دي ممنوعة في إعدادات البرنامج" };
  let decision = "refuse";
  if (policy.auto.includes(action)) decision = "auto";
  else if (policy.approval.includes(action)) decision = "approval";
  else return { decision: "refuse", reason: `البرنامج مش بيعرف يعمل «${action}»` };

  // A path outside the folders the person allowed is refused, not asked about: there is no
  // answer they could give that would make it run.
  const target = pathOf(action, args);
  if (typeof target === "string" && target.trim()) {
    try {
      await safePath(target, policy, { mustExist: action !== "fs.write" });
    } catch (error) {
      if (error?.code === "outside_roots") return { decision: "refuse", reason: String(error.message) };
      // A path that is not there is not a permission problem; execute says so with the same words.
    }
  }

  // A read of a credentials file is never a safe read.
  if (action === "fs.read" && typeof args?.path === "string" && looksSecret(args.path)) {
    return { decision: "approval", reason: "الملف ده ممكن يكون فيه كلمة سر" };
  }
  // The server may raise the bar, never lower it.
  if (serverApproval === "required" && decision === "auto") {
    return { decision: "approval", reason: "الطلب ده محتاج موافقة" };
  }
  return { decision, reason: "" };
}

/** The exact thing that will run, written for a person reading it in the chat. */
export function describe(action, args, policy) {
  switch (action) {
    case "sys.info":
      return { title: "معلومات عن الجهاز", detail: "", command: "" };
    case "fs.list":
      return { title: "عرض محتويات مجلد", detail: "", command: `ls ${args?.path ?? "~"}` };
    case "fs.read":
      return { title: "قراءة ملف", detail: "", command: `cat ${args?.path ?? ""}` };
    case "shell.run":
      return { title: "تنفيذ أمر", detail: `هيشتغل في: ${args?.cwd ?? policy.roots[0]}`, command: String(args?.command ?? "") };
    case "fs.write":
      return {
        title: "كتابة ملف",
        detail: `${String(args?.content ?? "").length} حرف`,
        command: `write ${args?.path ?? ""}`,
      };
    default:
      return { title: action, detail: "", command: "" };
  }
}

function clip(text, max) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n…(اتقطع عند ${max} حرف)`;
}

async function runShell(command, cwd, timeoutMs, maxOutput) {
  return await new Promise((resolvePromise) => {
    const started = Date.now();
    const child = spawn(command, { shell: true, cwd, env: process.env });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      if (out.length < maxOutput) out += d.toString();
    });
    child.stderr.on("data", (d) => {
      if (err.length < maxOutput) err += d.toString();
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolvePromise({ status: "error", output: "", error: String(e?.message ?? e), exit_code: null, duration_ms: Date.now() - started });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const combined = (out + (err ? `\n[stderr]\n${err}` : "")).trim();
      resolvePromise({
        status: timedOut ? "error" : code === 0 ? "ok" : "error",
        output: clip(combined, maxOutput),
        error: timedOut ? `الأمر عدّى ${Math.round(timeoutMs / 1000)} ثانية واتوقف` : null,
        exit_code: code,
        duration_ms: Date.now() - started,
      });
    });
  });
}

export async function execute(action, args, policy) {
  const started = Date.now();
  try {
    switch (action) {
      case "sys.info": {
        const info = {
          hostname: os.hostname(),
          platform: `${os.type()} ${os.release()} (${process.platform}/${process.arch})`,
          user: os.userInfo().username,
          node: process.version,
          cpus: os.cpus().length,
          memory_gb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
          home: os.homedir(),
          allowed_roots: policy.roots,
          time: new Date().toISOString(),
        };
        const text = Object.entries(info)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
          .join("\n");
        return { status: "ok", output: text, exit_code: 0, duration_ms: Date.now() - started };
      }
      case "fs.list": {
        const dir = await safePath(args?.path ?? policy.roots[0], policy);
        const entries = await readdir(dir, { withFileTypes: true });
        const rows = [];
        for (const entry of entries.slice(0, 200)) {
          let size = "";
          try {
            const s = await stat(join(dir, entry.name));
            size = entry.isDirectory() ? "<dir>" : `${s.size}`;
          } catch { /* vanished between readdir and stat */ }
          rows.push(`${entry.isDirectory() ? "d" : "-"} ${size.padStart(9)}  ${entry.name}`);
        }
        return { status: "ok", output: `${dir}\n${rows.join("\n") || "(فاضي)"}`, exit_code: 0, duration_ms: Date.now() - started };
      }
      case "fs.read": {
        const file = await safePath(args?.path, policy);
        const info = await stat(file);
        if (info.isDirectory()) throw new Error("ده مجلد مش ملف");
        const max = Math.min(Number(args?.max_bytes) || policy.max_read_bytes, policy.max_read_bytes);
        const buffer = await readFile(file);
        const slice = buffer.subarray(0, max);
        if (slice.includes(0)) throw new Error("الملف ده مش نص (فيه بايتات ثنائية)");
        const text = slice.toString("utf8");
        return {
          status: "ok",
          output: `${file} (${buffer.length} بايت${buffer.length > max ? "، أول " + max : ""})\n---\n${text}`,
          exit_code: 0,
          duration_ms: Date.now() - started,
        };
      }
      case "shell.run": {
        const cwd = args?.cwd ? await safePath(args.cwd, policy) : policy.roots[0];
        const command = String(args?.command ?? "").trim();
        if (!command) throw new Error("مفيش أمر في الطلب");
        const timeout = Math.min(Number(args?.timeout_ms) || policy.shell_timeout_ms, policy.shell_timeout_ms);
        return await runShell(command, cwd, timeout, policy.max_output_bytes);
      }
      case "fs.write": {
        const file = await safePath(args?.path, policy, { mustExist: false });
        const content = String(args?.content ?? "");
        if (content.length > 1024 * 1024) throw new Error("المحتوى كبير أوي");
        await writeFile(file, content, "utf8");
        return { status: "ok", output: `اتكتب ${content.length} حرف في ${file}`, exit_code: 0, duration_ms: Date.now() - started };
      }
      default:
        return { status: "error", output: "", error: `عملية غير معروفة: ${action}`, exit_code: null, duration_ms: Date.now() - started };
    }
  } catch (error) {
    return { status: "error", output: "", error: String(error?.message ?? error), exit_code: null, duration_ms: Date.now() - started };
  }
}
