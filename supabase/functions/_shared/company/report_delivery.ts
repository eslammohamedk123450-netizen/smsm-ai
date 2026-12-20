/**
 * Sending the 8pm report: one claim per company per day, the app chat first,
 * Telegram when the person linked it.
 *
 * The claim is the whole safety of this file. The scheduler fires every few
 * minutes, so without a claim the same day would be sent again on the next
 * tick, and a person woken by the same report twice stops reading it. The
 * claim row is inserted before anything is sent: the first writer wins, and
 * everyone after it sees the row and sends nothing. If nothing at all was
 * delivered - the app chat refused and Telegram was not linked - the claim is
 * released, so the next tick inside the window can try again.
 *
 * The message itself is not written here. It is `buildDailyReport` over the
 * day book, so the 8pm message and the page can never say different things.
 */

import { dayInCairo, COMPANY_TIMEZONE } from "./daybook.ts";
import type { Company } from "./types.ts";
import type { DailyReport } from "./report.ts";

/** The hour he asked for, in his own timezone. */
export const REPORT_HOUR = 20;
/** The window the send may land in, so a scheduler tick that is a few minutes late still sends. */
export const REPORT_WINDOW_MINUTES = 30;

export type DeliveryOutcome = { delivered: boolean; reason?: string; messageId?: number };

export type CompanyReportClient = {
  from: (table: string) => any;
};

/** His clock, not the server's: the report is at 8pm in Cairo. */
export function cairoClock(now: Date): { hour: number; minute: number; day: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: COMPANY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return { hour: hour === 24 ? 0 : hour, minute, day: dayInCairo(now.toISOString()) };
}

/** True between 20:00 and 20:29 in Cairo, which is the only time this sends. */
export function reportWindowOpen(now: Date): boolean {
  const { hour, minute } = cairoClock(now);
  const sinceHour = (hour - REPORT_HOUR) * 60 + minute;
  return sinceHour >= 0 && sinceHour < REPORT_WINDOW_MINUTES;
}

/**
 * Take the day's claim. Null means someone else already has it, and this send
 * must not happen.
 */
export async function claimDailyReport(
  client: CompanyReportClient,
  input: { companyId: string; userId: string; day: string },
): Promise<string | null> {
  const { data, error } = await client
    .from("company_reports")
    .upsert(
      { company_id: input.companyId, user_id: input.userId, day: input.day },
      { onConflict: "company_id,day", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) return null;
  const id = (data as { id?: unknown } | null)?.id;
  return typeof id === "string" && id ? id : null;
}

/** Give the claim back when nothing was delivered, so a later tick can try. */
export async function releaseDailyReport(client: CompanyReportClient, id: string): Promise<void> {
  try {
    await client.from("company_reports").delete().eq("id", id);
  } catch {
    // A claim that could not be released is a day that will not be retried
    // tonight. That is the safe direction: one missing report beats two sent.
  }
}

export async function recordReportOutcome(
  client: CompanyReportClient,
  id: string,
  input: { app: DeliveryOutcome; telegram: DeliveryOutcome },
): Promise<void> {
  try {
    await client.from("company_reports").update({
      app_delivered: input.app.delivered,
      app_reason: input.app.reason ?? null,
      telegram_delivered: input.telegram.delivered,
      telegram_reason: input.telegram.reason ?? null,
      // The message the destination accepted, by its own id. Null when nothing was sent, and null
      // when it sent but returned no id: the two are told apart by telegram_delivered beside it.
      telegram_message_id: input.telegram.delivered ? (input.telegram.messageId ?? null) : null,
      sent_at: input.app.delivered || input.telegram.delivered ? new Date().toISOString() : null,
    }).eq("id", id);
  } catch {
    // The report went out; failing to annotate the claim is not worth a retry.
  }
}

/**
 * The idempotency id, as a uuid.
 *
 * `suly_messages.request_id` is a uuid column, not text, so the day's report id
 * cannot be the readable string it wants to be. A uuid derived from the company
 * and the day keeps the property anyway: the same company and day always
 * produce the same id, so the unique index on that column refuses the second
 * copy even if the claim were lost. A name-derived (version 5) uuid is stable
 * across runs and servers, which a random one would not be.
 */
const REPORT_NAMESPACE = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

function uuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

export async function uuidV5(namespace: string, name: string): Promise<string> {
  const space = uuidBytes(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(space.length + nameBytes.length);
  input.set(space, 0);
  input.set(nameBytes, space.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input));
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The report for this company and day, as the uuid the message table wants. */
export async function reportRequestId(companyId: string, day: string): Promise<string> {
  return await uuidV5(REPORT_NAMESPACE, `company-report:${companyId}:${day}`);
}

/** The conversation the company's reports live in, made once and reused. */
async function conversationFor(
  client: CompanyReportClient,
  input: { userId: string; title: string },
): Promise<string | null> {
  try {
    const existing = await client
      .from("suly_conversations")
      .select("id")
      .eq("user_id", input.userId)
      .eq("title", input.title)
      .limit(1);
    const row = Array.isArray(existing?.data) ? existing.data[0] : existing?.data;
    const id = (row as { id?: unknown } | undefined)?.id;
    if (typeof id === "string" && id) return id;
    const created = await client
      .from("suly_conversations")
      .insert({ user_id: input.userId, title: input.title })
      .select("id")
      .single();
    const madeId = (created?.data as { id?: unknown } | null)?.id;
    return typeof madeId === "string" && madeId ? madeId : null;
  } catch {
    return null;
  }
}

/**
 * One message in the app chat. The request id is the day's report id, so a
 * second attempt on the same day writes nothing even if the claim was lost.
 */
export async function deliverToAppChat(
  client: CompanyReportClient,
  input: { userId: string; companyId: string; day: string; title: string; text: string },
): Promise<DeliveryOutcome & { conversationId?: string | null }> {
  const requestId = await reportRequestId(input.companyId, input.day);
  try {
    const already = await client
      .from("suly_messages")
      .select("id")
      .eq("request_id", requestId)
      .eq("user_id", input.userId)
      .maybeSingle();
    const existingId = (already?.data as { id?: unknown } | null)?.id;
    if (typeof existingId === "string" && existingId) return { delivered: true, reason: "already_sent" };
  } catch {
    // Reading first is an optimisation; the unique request id is the guard.
  }

  const conversationId = await conversationFor(client, { userId: input.userId, title: input.title });
  if (!conversationId) return { delivered: false, reason: "no_conversation", conversationId: null };

  const { error } = await client.from("suly_messages").insert({
    conversation_id: conversationId,
    user_id: input.userId,
    // The same columns the answer writer fills, so a report is an ordinary
    // message in his chat and nothing about it needs a special reader.
    model_id: null,
    role: "assistant",
    content: input.text,
    tokens_used: Math.ceil(input.text.length / 4),
    request_id: requestId,
    // A delivered row says what delivered it, the same way a background job's row does: a report is
    // recognisable as a report, not indistinguishable from her answering him.
    delivery_id: `company_report:${input.day}`,
  }).select("id").maybeSingle();
  if (error) {
    const message = String((error as { message?: unknown }).message ?? "");
    if (/duplicate|unique/i.test(message)) return { delivered: true, reason: "already_sent", conversationId };
    return { delivered: false, reason: `write_failed: ${message.slice(0, 80) || "unknown"}`, conversationId };
  }
  return { delivered: true, conversationId };
}

export type ReportSender = (input: { userId: string; text: string }) => Promise<DeliveryOutcome>;

/**
 * Send one company's day. Returns what happened, never throws: the scheduler
 * is not a place where a failed report should take the queue down.
 */
export async function sendCompanyReport(
  client: CompanyReportClient,
  input: {
    company: Company;
    userId: string;
    /** The day being reported. A prebuilt report supplies its own; a builder is given this one. */
    day?: string;
    /** The message, when it is already built. */
    report?: DailyReport;
    /** Built only after the claim is won, and told which day was claimed, so the two cannot split. */
    buildReport?: (day: string) => Promise<DailyReport>;
    telegram?: ReportSender;
    now?: Date;
  },
): Promise<{ sent: boolean; reason?: string; app: DeliveryOutcome; telegram: DeliveryOutcome }> {
  const now = input.now ?? new Date();
  const day = input.day ?? input.report?.day ?? cairoClock(now).day;
  // One day, from one place. A report built for a different day than the one
  // claimed would be filed under the wrong date and nobody would see it happen.
  if (input.report && input.report.day !== day) {
    return { sent: false, reason: "day_mismatch", app: { delivered: false }, telegram: { delivered: false } };
  }
  const claimId = await claimDailyReport(client, { companyId: input.company.id, userId: input.userId, day });
  if (!claimId) {
    return { sent: false, reason: "already_claimed", app: { delivered: false }, telegram: { delivered: false } };
  }

  let report = input.report ?? null;
  if (!report && input.buildReport) {
    try {
      report = await input.buildReport(day);
    } catch (error) {
      await releaseDailyReport(client, claimId);
      return { sent: false, reason: `build_failed: ${(error as Error).message.slice(0, 80)}`, app: { delivered: false }, telegram: { delivered: false } };
    }
  }
  if (!report) {
    await releaseDailyReport(client, claimId);
    return { sent: false, reason: "no_report", app: { delivered: false }, telegram: { delivered: false } };
  }
  if (report.day !== day) {
    await releaseDailyReport(client, claimId);
    return { sent: false, reason: "day_mismatch", app: { delivered: false }, telegram: { delivered: false } };
  }

  const title = `الشركة · ${input.company.name}`;
  const app = await deliverToAppChat(client, {
    userId: input.userId,
    companyId: input.company.id,
    day,
    title,
    text: report.text,
  });

  let telegram: DeliveryOutcome = { delivered: false, reason: "not_linked" };
  if (input.telegram) {
    try {
      telegram = await input.telegram({ userId: input.userId, text: report.text });
    } catch (error) {
      telegram = { delivered: false, reason: (error as Error).message.slice(0, 80) };
    }
  }

  if (!app.delivered && !telegram.delivered) {
    await releaseDailyReport(client, claimId);
    return { sent: false, reason: app.reason ?? telegram.reason ?? "not_delivered", app, telegram };
  }

  await recordReportOutcome(client, claimId, { app, telegram });
  console.info("Company report sent:", day, "app:", app.delivered, "telegram:", telegram.delivered, "at", now.toISOString());
  return { sent: true, app, telegram };
}
