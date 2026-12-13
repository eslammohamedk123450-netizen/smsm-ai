// The chat side of an approval: the two buttons under the card, and the same answer typed
// as a message for the case where a tap is not available.
//
// The webhook does not handle callback queries yet (`updates.ts` reports them as unsupported),
// so this module is written to be called from two places in telegram-webhook/handler.ts:
//
//   1. a callback_query whose data starts with "dev:"  →  parseDeviceCallback + decideDeviceJob
//   2. a plain message "موافق" / "لأ" while a job is waiting  →  decideDeviceJob
//
// Nothing here trusts the callback payload for identity: the Telegram user is resolved to an
// account through telegram_links, and the job must belong to that account's device.

type ServiceClient = {
  from: (table: string) => any;
};

export type DeviceCallback = { jobId: string; decision: "approved" | "denied" };

/** "dev:yes:<job id>" / "dev:no:<job id>" — anything else is not ours. */
export function parseDeviceCallback(data: string | undefined | null): DeviceCallback | null {
  if (!data) return null;
  const match = /^dev:(yes|no):([0-9a-f-]{36})$/i.exec(data.trim());
  if (!match) return null;
  return { jobId: match[2], decision: match[1].toLowerCase() === "yes" ? "approved" : "denied" };
}

/** The words a person may type instead of tapping, in the dialect they write in. */
export function readTypedDecision(text: string | undefined | null): "approved" | "denied" | null {
  const value = (text ?? "").trim().toLowerCase();
  if (!value) return null;
  if (/^(موافق|تمام|ينفع|أيوه|ايوه|ماشي|ok|yes|approve)$/.test(value)) return "approved";
  if (/^(لأ|لا|مش موافق|لأ شكرا|لأ شكراً|no|cancel|الغاء|إلغاء)$/.test(value)) return "denied";
  return null;
}

export async function decideDeviceJob(
  service: ServiceClient,
  { telegramUserId, jobId, decision, now = () => new Date() }: {
    telegramUserId: number | string;
    jobId: string;
    decision: "approved" | "denied";
    now?: () => Date;
  },
): Promise<{ ok: boolean; reply: string }> {
  const { data: link } = await service
    .from("telegram_links")
    .select("user_id")
    .eq("telegram_user_id", telegramUserId)
    .is("revoked_at", null)
    .maybeSingle();
  if (!link?.user_id) return { ok: false, reply: "مش عارف حسابك. اربط التليجرام الأول من الموقع." };

  const { data: job } = await service
    .from("device_bridge_jobs")
    .select("id, user_id, device_id, status, approval_expires_at")
    .eq("id", jobId)
    .maybeSingle();
  if (!job) return { ok: false, reply: "الطلب ده مش موجود." };
  if (job.user_id !== link.user_id) return { ok: false, reply: "الطلب ده مش بتاعك." };
  if (job.status !== "waiting_approval") return { ok: false, reply: "الطلب ده اتقرر خلاص." };

  const moment = now();
  if (job.approval_expires_at && new Date(job.approval_expires_at) < moment) {
    await service.from("device_bridge_jobs").update({
      decision: "expired",
      decided_at: moment.toISOString(),
      status: "denied",
      finished_at: moment.toISOString(),
    }).eq("id", jobId);
    return { ok: false, reply: "الموافقة انتهت صلاحيتها، فمش هيتنفّذ." };
  }

  const patch: Record<string, unknown> = {
    decision,
    decided_at: moment.toISOString(),
  };
  if (decision === "denied") {
    patch.status = "denied";
    patch.finished_at = moment.toISOString();
    patch.result = { status: "denied", output: "", error: "المستخدم رفض التنفيذ", finished_at: moment.toISOString() };
  }
  await service.from("device_bridge_jobs").update(patch).eq("id", jobId);

  return {
    ok: true,
    reply: decision === "approved" ? "تمام، هنفّذ على الجهاز." : "خلاص، مش هينفّذ حاجة.",
  };
}

/** The job this person has waiting, if any — what a typed «موافق» answers. */
export async function pendingJobForTelegramUser(
  service: ServiceClient,
  telegramUserId: number | string,
): Promise<string | null> {
  const { data: link } = await service
    .from("telegram_links")
    .select("user_id")
    .eq("telegram_user_id", telegramUserId)
    .is("revoked_at", null)
    .maybeSingle();
  if (!link?.user_id) return null;
  const { data: jobs } = await service
    .from("device_bridge_jobs")
    .select("id")
    .eq("user_id", link.user_id)
    .eq("status", "waiting_approval")
    .order("created_at", { ascending: false })
    .limit(1);
  return jobs?.[0]?.id ?? null;
}
