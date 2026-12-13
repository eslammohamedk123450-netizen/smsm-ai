// The person's own computer: what the agent can do on the machine they connected.
//
// A machine pairs once (the bridge program), stays connected, and takes one job at a time. These
// skills are the conversation's door to that machine: the agent lists the machines, reads a file
// from one, and asks one for its details. The job is a row in device_bridge_jobs; the machine's
// program picks it up over its own long poll, runs it, and writes the result back — this file
// never reaches the machine directly and never needs to know how it is connected.
//
// What is deliberately NOT here yet: running a shell command from the router. A command needs one
// approval, and there are currently two places that could ask for it (the router's own approval
// envelope before the job is queued, and the bridge's card before it runs). Two cards for one
// command is worse than one, so the command skill lands when those two surfaces are reconciled —
// the bridge's card is the one that carries the exact command and its working folder.
import { str, fail, type SkillSpec, type SkillResult } from "../types.ts";

export const DEVICE_FAMILY = "device";

interface DeviceRow {
  id: string;
  name: string;
  platform: string | null;
  last_seen_at: string | null;
  disconnected_at: string | null;
}

interface JobRow {
  id: string;
  status: string;
  result: { status?: string; output?: string; error?: string | null } | null;
}

/** The narrow slice of the service client these skills use, so a test can stand in for it. */
export interface DeviceClient {
  from: (table: string) => any;
}

export interface DeviceJobOutcome {
  ok: boolean;
  output: string;
  error: string | null;
  status: string;
}

const JOB_TIMEOUT_MS = 45_000;
const POLL_MS = 700;

/** A machine is online when its program said so in the last minute. */
export function deviceOnline(device: DeviceRow, now = Date.now()): boolean {
  if (device.disconnected_at) return false;
  if (!device.last_seen_at) return false;
  const seen = Date.parse(device.last_seen_at);
  return Number.isFinite(seen) && now - seen < 60_000;
}

export function deviceLine(device: DeviceRow, now = Date.now()): string {
  const state = deviceOnline(device, now) ? "متصل" : "مش متصل";
  return `• ${device.name}${device.platform ? ` (${device.platform})` : ""} · ${state}`;
}

async function machines(client: DeviceClient, userId: string): Promise<DeviceRow[]> {
  const { data, error } = await client
    .from("device_bridge_devices")
    .select("id,name,platform,last_seen_at,disconnected_at")
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) throw new Error(`device list failed: ${error.message ?? "unknown"}`);
  return (data ?? []) as DeviceRow[];
}

/**
 * The machine a request means. One connected machine is unambiguous; more than one needs a name,
 * and guessing there would run work on the wrong computer.
 */
export function pickDevice(devices: DeviceRow[], wanted?: string, now = Date.now()): { device?: DeviceRow; reason?: string } {
  if (devices.length === 0) {
    return { reason: "مفيش جهاز مربوط بحسابك. لو عايزني أشتغل على جهازك، نزّل البرنامج من صفحة ربط الكمبيوتر وشغّله، وبعدها اطلب تاني." };
  }
  const online = devices.filter((device) => deviceOnline(device, now));
  const pool = online.length ? online : devices;
  if (wanted) {
    const match = pool.find((device) => device.name.toLowerCase() === wanted.trim().toLowerCase())
      ?? pool.find((device) => device.name.toLowerCase().includes(wanted.trim().toLowerCase()));
    if (!match) {
      return { reason: `مفيش جهاز بالاسم ده. الأجهزة المتاحة: ${pool.map((d) => d.name).join("، ")}` };
    }
    return { device: match };
  }
  if (pool.length === 1) return { device: pool[0] };
  return { reason: `عندك أكتر من جهاز: ${pool.map((d) => d.name).join("، ")}. قول لي على أنهي واحد.` };
}

/** Queue one job and wait for the machine to answer it. */
export async function runDeviceJob(
  client: DeviceClient,
  input: { userId: string; deviceId: string; action: string; args: Record<string, unknown>; timeoutMs?: number; pollMs?: number },
): Promise<DeviceJobOutcome> {
  const { data: inserted, error: insertError } = await client
    .from("device_bridge_jobs")
    .insert({
      device_id: input.deviceId,
      user_id: input.userId,
      action: input.action,
      args: input.args,
      approval: "auto",
      status: "queued",
    })
    .select("id,status,result")
    .single();
  if (insertError || !inserted?.id) {
    throw new Error(`device job failed: ${insertError?.message ?? "no row"}`);
  }
  const jobId = String(inserted.id);
  const deadline = Date.now() + (input.timeoutMs ?? JOB_TIMEOUT_MS);
  const pollMs = input.pollMs ?? POLL_MS;
  for (;;) {
    const { data, error } = await client
      .from("device_bridge_jobs")
      .select("id,status,result")
      .eq("id", jobId)
      .maybeSingle();
    if (error) throw new Error(`device job read failed: ${error.message ?? "unknown"}`);
    const job = data as JobRow | null;
    if (job && ["done", "error", "denied", "blocked", "expired"].includes(job.status)) {
      return {
        ok: job.status === "done",
        output: String(job.result?.output ?? ""),
        error: job.result?.error ?? (job.status === "done" ? null : job.status),
        status: job.status,
      };
    }
    if (Date.now() > deadline) {
      return { ok: false, output: "", error: "الجهاز ما ردّش في الوقت المتوقع", status: "timeout" };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

function machineRefusal(outcome: DeviceJobOutcome): SkillResult {
  if (outcome.status === "timeout") {
    return fail("الجهاز ما ردّش في الوقت المتوقع. لو النافذة مقفولة، افتحها وبعدها جرّب تاني.", "device_timeout");
  }
  const reason = outcome.error ? ` (${outcome.error})` : "";
  return fail(`الجهاز رفض الطلب ده${reason}.`, outcome.status);
}

export const DEVICE_SKILLS: SkillSpec[] = [
  {
    id: "device.list",
    title: "أجهزة المستخدم",
    family: DEVICE_FAMILY,
    description:
      "يعرض أجهزة الكمبيوتر اللي المستخدم ربطها بسولينا وهل كل واحد متصل ولا لأ. استخدمها قبل أي طلب على جهاز، أو لما يسأل «فين أجهزتي».",
    runner: "docgen",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "supabase/functions/_shared/device_bridge/core.mjs",
    status: "native",
    notes: "Reads device_bridge_devices for the signed-in account only.",
    run: async (_input, ctx) => {
      const devices = await machines(ctx.supabase as DeviceClient, ctx.userId);
      if (devices.length === 0) {
        return {
          ok: true,
          text: "مفيش أي جهاز مربوط بحسابك دلوقتي. من صفحة ربط الكمبيوتر تنزّل برنامج صغير، تشغّله، وتدوس «اربط الجهاز ده».",
          data: { devices: [] },
        };
      }
      const lines = devices.map((device) => deviceLine(device));
      const online = devices.filter((device) => deviceOnline(device)).length;
      return {
        ok: true,
        text: `أجهزتك (${online} متصل من ${devices.length}):\n${lines.join("\n")}`,
        data: { devices: devices.map((device) => ({ id: device.id, name: device.name, online: deviceOnline(device) })) },
      };
    },
  },
  {
    id: "device.read_file",
    title: "قراءة ملف من جهاز المستخدم",
    family: DEVICE_FAMILY,
    description:
      "يقرأ ملفاً نصياً موجوداً على جهاز المستخدم اللي ربطة، ويرجّع محتواه. استخدمها لما المستخدم يقول «افتح الملف اللي على جهازي» أو يطلب محتوى ملف عنده على الكمبيوتر مش مرفوع في الشات.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    props: {
      path: str("مسار الملف على جهاز المستخدم، مثال C:\\Users\\me\\notes.txt أو ~/notes.txt"),
      device: str("اسم الجهاز، لو المستخدم عنده أكتر من جهاز مربوط"),
    },
    required: ["path"],
    source: "supabase/functions/_shared/device_bridge/core.mjs",
    status: "native",
    notes: "The machine reads it; the bridge refuses anything outside the folders the person allowed.",
    run: async (input, ctx) => {
      const devices = await machines(ctx.supabase as DeviceClient, ctx.userId);
      const picked = pickDevice(devices, typeof input.device === "string" ? input.device : undefined);
      if (!picked.device) return fail(picked.reason ?? "مش عارف أشتغل على أنهي جهاز.", "no_device");
      const outcome = await runDeviceJob(ctx.supabase as DeviceClient, {
        userId: ctx.userId,
        deviceId: picked.device.id,
        action: "fs.read",
        args: { path: String(input.path ?? "") },
      });
      if (!outcome.ok) return machineRefusal(outcome);
      return { ok: true, text: outcome.output, data: { device: picked.device.name, path: input.path } };
    },
  },
  {
    id: "device.info",
    title: "معلومات جهاز المستخدم",
    family: DEVICE_FAMILY,
    description:
      "يسأل جهاز المستخدم عن نفسه: اسمه، نظام التشغيل، الذاكرة، والمجلدات المسموح بيها. استخدمها لما يسأل عن مواصفات جهازه أو لو محتاج تعرف النظام قبل أي خطوة.",
    runner: "docgen",
    effect: "read",
    tier: "act",
    props: { device: str("اسم الجهاز، لو فيه أكتر من جهاز مربوط") },
    required: [],
    source: "supabase/functions/_shared/device_bridge/core.mjs",
    status: "native",
    run: async (input, ctx) => {
      const devices = await machines(ctx.supabase as DeviceClient, ctx.userId);
      const picked = pickDevice(devices, typeof input.device === "string" ? input.device : undefined);
      if (!picked.device) return fail(picked.reason ?? "مش عارف أشتغل على أنهي جهاز.", "no_device");
      const outcome = await runDeviceJob(ctx.supabase as DeviceClient, {
        userId: ctx.userId,
        deviceId: picked.device.id,
        action: "sys.info",
        args: {},
      });
      if (!outcome.ok) return machineRefusal(outcome);
      return { ok: true, text: outcome.output, data: { device: picked.device.name } };
    },
  },
];
