// Solina device bridge — relay core.
//
// This is the server half of «ربط الكمبيوتر»: a machine pairs once, stays connected,
// and the agent can ask it to run something. Everything that changes the machine passes
// through an approval the person gives in the chat, except a short list of read-only
// actions the bridge itself is allowed to run (see bridge/policy.json — the machine's
// own policy wins over anything the server says).
//
// Written against the Web APIs only (Request/Response/crypto) so the same file runs under
// Node (relay/server.mjs) and Deno (supabase/functions/device-relay). No dependencies.
//
// Storage is behind a small interface (`store`) so the memory store used here and the
// Postgres store used in production can be swapped without touching the routes.

const enc = new TextEncoder();

export const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I — people read these aloud

export function newPairCode(random = crypto) {
  const bytes = new Uint8Array(8);
  random.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 8; i += 1) {
    out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
    if (i === 3) out += "-";
  }
  return out;
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time-ish compare for hex digests of equal length. */
function sameDigest(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Memory store: the reference implementation, and what the tests run against.
// ---------------------------------------------------------------------------

export class MemoryStore {
  constructor() {
    this.devices = new Map(); // device_id -> device
    this.pairs = new Map(); // code -> pairing
    this.jobs = new Map(); // job_id -> job
    this.waiters = new Map(); // device_id -> Set<resolve>
    this.seq = 0;
  }

  id(prefix) {
    this.seq += 1;
    return `${prefix}-${Date.now().toString(36)}${this.seq.toString(36).padStart(3, "0")}`;
  }

  async putPairing(p) {
    this.pairs.set(p.code, p);
    return p;
  }
  async getPairing(code) {
    return this.pairs.get(code) ?? null;
  }
  async putDevice(d) {
    this.devices.set(d.id, d);
    return d;
  }
  async getDevice(id) {
    return this.devices.get(id) ?? null;
  }
  async listDevicesForUser(userId) {
    return [...this.devices.values()].filter((d) => d.user_id === userId);
  }
  async putJob(j) {
    this.jobs.set(j.id, j);
    return j;
  }
  async getJob(id) {
    return this.jobs.get(id) ?? null;
  }
  async listJobsForDevice(deviceId, limit = 20) {
    return [...this.jobs.values()]
      .filter((j) => j.device_id === deviceId)
      .sort((a, b) => b.created_seq - a.created_seq)
      .slice(0, limit);
  }
  async listPendingApprovals(deviceId) {
    return [...this.jobs.values()].filter(
      (j) => j.device_id === deviceId && j.status === "waiting_approval",
    );
  }

  /** Resolve a waiter the moment a job lands for this device. */
  notify(deviceId) {
    const set = this.waiters.get(deviceId);
    if (!set) return;
    for (const resolve of set) resolve();
    set.clear();
  }

  /** Long-poll: hand the oldest queued job to this device, or null after waitMs. */
  async takeJob(deviceId, waitMs) {
    const take = () => {
      const queued = [...this.jobs.values()]
        .filter((j) => j.device_id === deviceId && j.status === "queued")
        .sort((a, b) => a.created_seq - b.created_seq);
      const job = queued[0] ?? null;
      if (!job) return null;
      job.status = "running";
      job.leased_at = Date.now();
      return job;
    };
    const first = take();
    if (first || waitMs <= 0) return first;
    await new Promise((resolve) => {
      const set = this.waiters.get(deviceId) ?? new Set();
      this.waiters.set(deviceId, set);
      const timer = setTimeout(() => {
        set.delete(done);
        resolve();
      }, waitMs);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      set.add(done);
    });
    return take();
  }
}

// ---------------------------------------------------------------------------
// Chat adapter: how an approval reaches the person.
// ---------------------------------------------------------------------------

/** Prints the approval card to the server log. Used by the tests and by local runs. */
export function consoleChat({ log = console.log } = {}) {
  return {
    async askApproval(card) {
      log("\n" + card.text + "\n");
      return { delivered: true, via: "console" };
    },
    async tell(text) {
      log(`[chat] ${text}`);
      return { delivered: true, via: "console" };
    },
  };
}

/**
 * Telegram driver: the same card, with two buttons, to the owner's chat.
 * `fetchImpl` is injectable so this never becomes a hidden network call in a test.
 */
export function telegramChat({ token, chatId, fetchImpl = fetch, apiBase = "https://api.telegram.org" }) {
  const send = async (body) => {
    const res = await fetchImpl(`${apiBase}/bot${token}/${body.text ? "sendMessage" : "sendMessage"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { delivered: res.ok, via: "telegram", status: res.status };
  };
  return {
    async askApproval(card) {
      return send({
        chat_id: chatId,
        text: card.text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ موافق", callback_data: `dev:yes:${card.job_id}` },
              { text: "❌ لأ", callback_data: `dev:no:${card.job_id}` },
            ],
          ],
        },
      });
    },
    async tell(text) {
      return send({ chat_id: chatId, text, disable_web_page_preview: true });
    },
  };
}

// ---------------------------------------------------------------------------
// The relay itself.
// ---------------------------------------------------------------------------

const DEFAULTS = {
  pairTtlMs: 10 * 60 * 1000,
  approvalTtlMs: 10 * 60 * 1000,
  jobLeaseMs: 90 * 1000,
  maxWaitMs: 25 * 1000,
  maxOutputBytes: 200 * 1024,
  heartbeatOfflineAfterMs: 60 * 1000,
};

export function createRelay(options = {}) {
  const store = options.store ?? new MemoryStore();
  const chat = options.chat ?? consoleChat();
  const config = { ...DEFAULTS, ...(options.config ?? {}) };
  const now = options.now ?? (() => Date.now());
  // How the relay learns who the person is. Production passes a Supabase-JWT verifier;
  // the reference server passes a demo identity and says so on the page.
  const identify = options.identify ?? (async () => null);

  const json = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });

  const bad = (status, code, message) => json(status, { error: code, message });

  async function body(request) {
    try {
      const text = await request.text();
      if (!text) return {};
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function deviceFromRequest(request, payload) {
    const header = request.headers.get("authorization") ?? "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const deviceId = payload?.device_id ?? request.headers.get("x-solina-device") ?? "";
    if (!bearer || !deviceId) return null;
    const device = await store.getDevice(deviceId);
    if (!device || device.revoked_at) return null;
    const digest = await sha256Hex(bearer);
    if (!sameDigest(digest, device.token_hash)) return null;
    return device;
  }

  function publicDevice(d) {
    const online = now() - (d.last_seen_at ?? 0) < config.heartbeatOfflineAfterMs && !d.disconnected_at;
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      bridge_version: d.bridge_version,
      online,
      last_seen_at: d.last_seen_at ? new Date(d.last_seen_at).toISOString() : null,
      created_at: new Date(d.created_at).toISOString(),
    };
  }

  function publicJob(j) {
    return {
      id: j.id,
      action: j.action,
      args: j.args,
      approval: j.approval,
      status: j.status,
      created_at: new Date(j.created_at).toISOString(),
      result: j.result ?? null,
      decision: j.decision ?? null,
    };
  }

  // -- pairing ------------------------------------------------------------

  async function pairStart(request) {
    const payload = await body(request);
    if (!payload) return bad(400, "bad_json", "body must be JSON");
    const name = String(payload.device_name ?? "").trim().slice(0, 60) || "جهاز";
    const platform = String(payload.platform ?? "").slice(0, 40);
    const bridgeVersion = String(payload.bridge_version ?? "").slice(0, 20);
    const secret = randomToken(24);
    let code = newPairCode();
    while (await store.getPairing(code)) code = newPairCode();
    const pairing = {
      code,
      device_name: name,
      platform,
      bridge_version: bridgeVersion,
      secret_hash: await sha256Hex(secret),
      created_at: now(),
      expires_at: now() + config.pairTtlMs,
      device_id: null,
    };
    await store.putPairing(pairing);
    return json(200, {
      code,
      secret,
      expires_in: Math.floor(config.pairTtlMs / 1000),
      // The bridge opens this; the page shows the code and one button.
      pair_url: `${config.publicUrl ?? ""}/connect?code=${encodeURIComponent(code)}`,
    });
  }

  async function pairStatus(request, url) {
    const code = url.searchParams.get("code") ?? "";
    const pairing = await store.getPairing(code);
    if (!pairing) return bad(404, "unknown_code", "no pairing for this code");
    if (now() > pairing.expires_at) return json(200, { status: "expired" });
    if (pairing.device_id) {
      const device = await store.getDevice(pairing.device_id);
      return json(200, {
        status: "linked",
        device: device ? publicDevice(device) : null,
      });
    }
    return json(200, {
      status: "pending",
      device_name: pairing.device_name,
      platform: pairing.platform,
      expires_at: new Date(pairing.expires_at).toISOString(),
    });
  }

  async function pairPoll(request) {
    const payload = await body(request);
    if (!payload) return bad(400, "bad_json", "body must be JSON");
    const pairing = await store.getPairing(String(payload.code ?? ""));
    if (!pairing) return bad(404, "unknown_code", "no pairing for this code");
    if (!sameDigest(await sha256Hex(String(payload.secret ?? "")), pairing.secret_hash)) {
      return bad(403, "bad_secret", "this code was not started by this program");
    }
    if (now() > pairing.expires_at) return json(200, { status: "expired" });
    if (!pairing.device_id) return json(200, { status: "pending" });
    const device = await store.getDevice(pairing.device_id);
    if (!device) return bad(410, "device_gone", "the machine was removed before it collected its token");
    // The token is minted here, handed over once, and never stored in clear: the row keeps
    // only its hash, so a stolen pairing row is not a usable machine credential.
    if (pairing.issued_token) return bad(409, "token_already_issued", "this code was already used");
    const token = randomToken(32);
    device.token_hash = await sha256Hex(token);
    device.last_seen_at = now();
    await store.putDevice(device);
    pairing.issued_token = true;
    await store.putPairing(pairing);
    return json(200, { status: "linked", device_id: device.id, device_token: token });
  }

  async function pairConfirm(request) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const payload = await body(request);
    if (!payload) return bad(400, "bad_json", "body must be JSON");
    const pairing = await store.getPairing(String(payload.code ?? ""));
    if (!pairing) return bad(404, "unknown_code", "no pairing for this code");
    if (now() > pairing.expires_at) return bad(410, "expired", "this code expired; start the program again");
    if (pairing.device_id) return json(200, { status: "linked", device: publicDevice(await store.getDevice(pairing.device_id)) });

    // The machine named itself when it asked for the code; the page may name it instead.
    // Optional and cosmetic: an empty or silly value falls back to what the bridge sent.
    const asked = typeof payload.device_name === "string" ? payload.device_name.trim().slice(0, 60) : "";
    const device = {
      id: store.id("dev"),
      user_id: who.user_id,
      name: asked || pairing.device_name,
      platform: pairing.platform,
      bridge_version: pairing.bridge_version,
      // Empty until the machine collects its token on the next poll: a device nobody claimed
      // is a device no token can authenticate.
      token_hash: "",
      created_at: now(),
      last_seen_at: now(),
      disconnected_at: null,
      revoked_at: null,
    };
    await store.putDevice(device);
    pairing.device_id = device.id;
    pairing.issued_token = false;
    pairing.linked_at = now();
    await store.putPairing(pairing);
    await chat.tell(`تم ربط جهاز «${device.name}». من دلوقتي أقدر أشتغل عليه لما تطلب.`, who.user_id);
    return json(200, { status: "linked", device: publicDevice(device) });
  }

  // -- device presence ----------------------------------------------------

  async function heartbeat(request) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    device.last_seen_at = now();
    device.disconnected_at = null;
    if (payload?.bridge_version) device.bridge_version = String(payload.bridge_version).slice(0, 20);
    await store.putDevice(device);
    return json(200, { ok: true, server_time: new Date(now()).toISOString() });
  }

  async function disconnect(request) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    device.disconnected_at = now();
    await store.putDevice(device);
    return json(200, { ok: true });
  }

  // -- jobs ---------------------------------------------------------------

  async function jobsNext(request) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    device.last_seen_at = now();
    device.disconnected_at = null;
    await store.putDevice(device);
    const waitMs = Math.min(Math.max(Number(payload?.wait_seconds ?? 20) * 1000, 0), config.maxWaitMs);
    const job = await store.takeJob(device.id, waitMs);
    return json(200, { job: job ? publicJob(job) : null, server_time: new Date(now()).toISOString() });
  }

  async function jobResult(request, jobId) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    const job = await store.getJob(jobId);
    if (!job || job.device_id !== device.id) return bad(404, "unknown_job", "no such job on this device");
    if (job.status === "done" || job.status === "denied" || job.status === "error") {
      return json(200, { ok: true, duplicate: true, job: publicJob(job) });
    }
    const status = ["ok", "error", "denied", "blocked", "expired"].includes(payload?.status)
      ? payload.status
      : "error";
    let output = typeof payload?.output === "string" ? payload.output : "";
    if (output.length > config.maxOutputBytes) output = output.slice(0, config.maxOutputBytes) + "\n…(مقطوع)";
    job.status = status === "ok" ? "done" : status;
    job.result = {
      status,
      output,
      error: typeof payload?.error === "string" ? payload.error.slice(0, 4000) : null,
      exit_code: Number.isInteger(payload?.exit_code) ? payload.exit_code : null,
      duration_ms: Number.isFinite(payload?.duration_ms) ? Math.round(payload.duration_ms) : null,
      finished_at: new Date(now()).toISOString(),
    };
    job.finished_at = now();
    await store.putJob(job);
    return json(200, { ok: true, job: publicJob(job) });
  }

  /**
   * The bridge says: I am about to do this, and my own policy says it needs a human.
   * The card is built by the bridge, so what the person reads is the exact thing that
   * will run — not a paraphrase written by a model upstream.
   */
  async function approvalRequest(request, jobId) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    const job = await store.getJob(jobId);
    if (!job || job.device_id !== device.id) return bad(404, "unknown_job", "no such job on this device");
    if (job.status === "done" || job.status === "denied") return json(200, { status: job.status });
    job.status = "waiting_approval";
    job.summary = {
      title: String(payload?.summary?.title ?? "").slice(0, 200),
      detail: String(payload?.summary?.detail ?? "").slice(0, 2000),
      command: String(payload?.summary?.command ?? "").slice(0, 2000),
    };
    job.approval_expires_at = now() + config.approvalTtlMs;
    await store.putJob(job);
    const card = {
      job_id: job.id,
      user_id: device.user_id,
      device: device.name,
      text: approvalCardText(device, job),
    };
    const delivery = await chat.askApproval(card);
    return json(200, { status: "waiting_approval", expires_at: new Date(job.approval_expires_at).toISOString(), delivered: delivery?.delivered ?? false });
  }

  function approvalCardText(device, job) {
    const s = job.summary ?? {};
    const lines = [
      `🔐 محتاج موافقتك قبل ما أنفّذ على جهاز «${device.name}»`,
      "",
    ];
    if (s.command) lines.push(`الأمر: ${escapeHtml(s.command)}`);
    if (s.detail) lines.push(escapeHtml(s.detail));
    if (!s.command && !s.detail) lines.push(`الطلب: ${job.action}`);
    lines.push("");
    lines.push("لو مش عايز، اضغط لأ وهيتلغى من غير ما يتنفّذ.");
    return lines.join("\n");
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  }

  /** The bridge asks, in a loop, whether the person answered yet. */
  async function jobDecision(request, jobId) {
    const payload = await body(request);
    const device = await deviceFromRequest(request, payload);
    if (!device) return bad(401, "unauthorized", "unknown device or bad token");
    const job = await store.getJob(jobId);
    if (!job || job.device_id !== device.id) return bad(404, "unknown_job", "no such job on this device");
    if (job.decision) {
      return json(200, { decision: job.decision, decided_at: new Date(job.decided_at).toISOString() });
    }
    if (now() > (job.approval_expires_at ?? 0)) {
      job.decision = "expired";
      job.decided_at = now();
      await store.putJob(job);
      return json(200, { decision: "expired" });
    }
    return json(200, { decision: "pending", expires_at: new Date(job.approval_expires_at ?? 0).toISOString() });
  }

  /** The chat button (or the app) lands here. Only the account that owns the device may decide. */
  async function decide(request, jobId) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const payload = await body(request);
    const decision = payload?.decision === "approved" || payload?.decision === "denied" ? payload.decision : null;
    if (!decision) return bad(400, "bad_decision", "decision must be approved or denied");
    const job = await store.getJob(jobId);
    if (!job) return bad(404, "unknown_job", "no such job");
    const device = await store.getDevice(job.device_id);
    if (!device || device.user_id !== who.user_id) return bad(403, "not_your_device", "this device belongs to another account");
    if (job.status !== "waiting_approval") return bad(409, "not_waiting", `job is ${job.status}`);
    if (now() > (job.approval_expires_at ?? 0)) {
      job.decision = "expired";
      job.decided_at = now();
      await store.putJob(job);
      return json(200, { status: "expired" });
    }
    job.decision = decision;
    job.decided_at = now();
    if (decision === "denied") {
      job.status = "denied";
      job.finished_at = now();
      job.result = { status: "denied", output: "", error: "المستخدم رفض التنفيذ", finished_at: new Date(now()).toISOString() };
    }
    await store.putJob(job);
    return json(200, { status: job.status, decision });
  }

  // -- the agent side -----------------------------------------------------

  /**
   * What the agent (or the person in the chat) calls to get something done on a machine.
   * `approval: "required"` forces the approval step even for an action the bridge would
   * run on its own; the bridge can also raise the bar itself. Nothing here can lower it.
   */
  async function agentRun(request) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const payload = await body(request);
    if (!payload) return bad(400, "bad_json", "body must be JSON");
    const device = await store.getDevice(String(payload.device_id ?? ""));
    if (!device || device.user_id !== who.user_id) return bad(404, "unknown_device", "no such device on this account");
    if (device.disconnected_at) return bad(409, "device_offline", "this device is disconnected");
    const action = String(payload.action ?? "");
    if (!action) return bad(400, "bad_action", "action is required");
    const job = {
      id: store.id("job"),
      device_id: device.id,
      user_id: who.user_id,
      action,
      args: payload.args && typeof payload.args === "object" ? payload.args : {},
      approval: payload.approval === "required" ? "required" : "auto",
      status: "queued",
      created_at: now(),
      created_seq: ++store.seq,
      lease_expires_at: now() + config.jobLeaseMs,
    };
    await store.putJob(job);
    store.notify?.(device.id);
    return json(200, { job: publicJob(job) });
  }

  async function jobGet(request, jobId) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const job = await store.getJob(jobId);
    if (!job) return bad(404, "unknown_job", "no such job");
    if (job.user_id !== who.user_id) return bad(403, "not_your_job", "this job belongs to another account");
    // A job that was handed to a machine and never answered is not "running" any more.
    if (job.status === "running" && now() > (job.lease_expires_at ?? 0) + config.jobLeaseMs) {
      job.status = "expired";
      job.result = { status: "expired", output: "", error: "الجهاز فصل قبل ما يخلّص", finished_at: new Date(now()).toISOString() };
      job.finished_at = now();
      await store.putJob(job);
    }
    return json(200, { job: publicJob(job) });
  }

  async function devices(request) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const list = await store.listDevicesForUser(who.user_id);
    return json(200, { devices: list.map(publicDevice) });
  }

  async function approvals(request, url) {
    const who = await identify(request);
    if (!who?.user_id) return bad(401, "sign_in_required", "sign in first");
    const deviceId = url.searchParams.get("device_id");
    const devicesOfUser = await store.listDevicesForUser(who.user_id);
    const ids = deviceId ? devicesOfUser.filter((d) => d.id === deviceId).map((d) => d.id) : devicesOfUser.map((d) => d.id);
    const out = [];
    for (const id of ids) {
      for (const job of await store.listPendingApprovals(id)) {
        out.push({ job_id: job.id, device_id: id, action: job.action, summary: job.summary, expires_at: new Date(job.approval_expires_at ?? 0).toISOString() });
      }
    }
    return json(200, { approvals: out });
  }

  // -- router -------------------------------------------------------------

  async function handle(request) {
    const url = new URL(request.url);
    // The same route table serves three shapes: /v1/... locally, /functions/v1/device-relay/v1/...
    // when called directly, and /device-relay/v1/... as the gateway hands it to the function.
    // Everything before the protocol's own /v1/ is the deployment's business, not a route.
    const marker = url.pathname.indexOf("/v1/");
    const path = (marker >= 0 ? url.pathname.slice(marker) : url.pathname).replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();
    const route = `${method} ${path}`;

    if (route === "GET /v1/health") return json(200, { ok: true, time: new Date(now()).toISOString() });
    if (route === "POST /v1/pair/start") return pairStart(request);
    if (route === "GET /v1/pair/status") return pairStatus(request, url);
    if (route === "POST /v1/pair/poll") return pairPoll(request);
    if (route === "POST /v1/pair/confirm") return pairConfirm(request);
    if (route === "POST /v1/device/heartbeat") return heartbeat(request);
    if (route === "POST /v1/device/disconnect") return disconnect(request);
    if (route === "POST /v1/jobs/next") return jobsNext(request);
    if (route === "GET /v1/devices") return devices(request);
    if (route === "POST /v1/agent/run") return agentRun(request);
    if (route === "GET /v1/approvals") return approvals(request, url);

    let m = path.match(/^\/v1\/jobs\/([^/]+)\/result$/);
    if (m && method === "POST") return jobResult(request, decodeURIComponent(m[1]));
    m = path.match(/^\/v1\/jobs\/([^/]+)\/approval-request$/);
    if (m && method === "POST") return approvalRequest(request, decodeURIComponent(m[1]));
    m = path.match(/^\/v1\/jobs\/([^/]+)\/decision$/);
    if (m && method === "POST") return jobDecision(request, decodeURIComponent(m[1]));
    m = path.match(/^\/v1\/jobs\/([^/]+)$/);
    if (m && method === "GET") return jobGet(request, decodeURIComponent(m[1]));
    m = path.match(/^\/v1\/approvals\/([^/]+)\/decide$/);
    if (m && method === "POST") return decide(request, decodeURIComponent(m[1]));

    return bad(404, "no_route", `${method} ${path} is not a route`);
  }

  return { handle, store, config, chat, identify };
}
