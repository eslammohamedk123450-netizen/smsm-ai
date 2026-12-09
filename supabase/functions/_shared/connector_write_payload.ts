/**
 * The exact fields a connector write will send.
 *
 * A free-text instruction handed to a vendor that composes the message on its
 * side cannot be shown to the user before it runs, so it cannot be approved.
 * A write now carries concrete fields instead: they are validated here, shown
 * on the approval card, and sent back unchanged to be executed.
 *
 * Nothing is defaulted or invented. A field that cannot be derived is a
 * refusal that names the field.
 */

export type ConnectorWriteToolkit = "gmail" | "googlecalendar";

export type ConnectorWritePayload = {
  toolkit: ConnectorWriteToolkit;
  /** Canonical fields, in the order the card renders them. */
  fields: Array<{ key: string; label: string; value: string }>;
  /** The same values as the vendor call arguments. */
  arguments: Record<string, unknown>;
};

export type ConnectorWriteValidation =
  | { ok: true; payload: ConnectorWritePayload }
  | { ok: false; missing: string[]; invalid: string[] };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const MAX_SUBJECT = 400;
const MAX_BODY = 20_000;
const MAX_ATTENDEES = 50;

const ALIASES: Record<string, Record<string, string[]>> = {
  gmail: {
    to: ["to", "recipient", "recipient_email", "to_email"],
    subject: ["subject"],
    body: ["body", "body_text", "message", "text"],
    cc: ["cc"],
  },
  googlecalendar: {
    title: ["title", "summary"],
    start: ["start", "start_time", "start_datetime", "startTime"],
    end: ["end", "end_time", "end_datetime", "endTime"],
    attendees: ["attendees", "participants", "invitees"],
    description: ["description", "notes"],
    location: ["location"],
  },
};

function pick(source: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (alias in source && source[alias] !== undefined) return source[alias];
  }
  return undefined;
}

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asEmailList(value: unknown): { ok: true; emails: string[] } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, emails: [] };
  const raw = Array.isArray(value) ? value : [value];
  const emails: string[] = [];
  for (const entry of raw) {
    const text = asText(entry);
    if (!text || !EMAIL_PATTERN.test(text)) return { ok: false };
    emails.push(text);
  }
  return { ok: true, emails };
}

function fail(missing: string[] = [], invalid: string[] = []): ConnectorWriteValidation {
  return { ok: false, missing, invalid };
}

/**
 * Validate what the model (or the approving client) supplied for one toolkit.
 * Every refusal names the field so the caller can say which one is absent or
 * unusable instead of guessing or sending an empty value.
 */
export function validateConnectorWritePayload(toolkit: unknown, raw: unknown): ConnectorWriteValidation {
  if (toolkit !== "gmail" && toolkit !== "googlecalendar") return fail([], ["toolkit"]);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(toolkit === "gmail" ? ["recipient", "subject", "body"] : ["title", "start", "end"]);
  }
  const source = raw as Record<string, unknown>;
  const aliases = ALIASES[toolkit];

  if (toolkit === "gmail") {
    const missing: string[] = [];
    const invalid: string[] = [];
    const recipient = pick(source, aliases.to);
    const recipients = asEmailList(recipient);
    if (recipient === undefined || recipient === null || (typeof recipient === "string" && recipient.trim() === "")) missing.push("recipient");
    else if (!recipients.ok) invalid.push("recipient");

    const subject = asText(pick(source, aliases.subject));
    const subjectRaw = pick(source, aliases.subject);
    if (subjectRaw === undefined || subjectRaw === null || (typeof subjectRaw === "string" && subjectRaw.trim() === "")) missing.push("subject");
    else if (!subject) invalid.push("subject");
    else if (subject.length > MAX_SUBJECT) invalid.push("subject");

    const bodyRaw = pick(source, aliases.body);
    const body = asText(bodyRaw);
    if (bodyRaw === undefined || bodyRaw === null || (typeof bodyRaw === "string" && bodyRaw.trim() === "")) missing.push("body");
    else if (!body) invalid.push("body");
    else if (body.length > MAX_BODY) invalid.push("body");

    const cc = asEmailList(pick(source, aliases.cc));
    if (!cc.ok) invalid.push("cc");

    if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
    const to = (recipients.ok ? recipients.emails : []).join(", ");
    return {
      ok: true,
      payload: {
        toolkit,
        fields: [
          { key: "to", label: "recipient", value: to },
          { key: "subject", label: "subject", value: subject! },
          { key: "body", label: "body", value: body! },
          ...(cc.ok && cc.emails.length > 0 ? [{ key: "cc", label: "cc", value: cc.emails.join(", ") }] : []),
        ],
        arguments: {
          recipient_email: to,
          subject: subject!,
          body: body!,
          ...(cc.ok && cc.emails.length > 0 ? { cc: cc.emails } : {}),
        },
      },
    };
  }

  const missing: string[] = [];
  const invalid: string[] = [];
  const titleRaw = pick(source, aliases.title);
  const title = asText(titleRaw);
  if (titleRaw === undefined || titleRaw === null || (typeof titleRaw === "string" && titleRaw.trim() === "")) missing.push("title");
  else if (!title) invalid.push("title");

  const startRaw = asText(pick(source, aliases.start));
  const endRaw = asText(pick(source, aliases.end));
  const startMs = startRaw ? Date.parse(startRaw) : Number.NaN;
  const endMs = endRaw ? Date.parse(endRaw) : Number.NaN;
  if (!startRaw) missing.push("start");
  else if (!Number.isFinite(startMs)) invalid.push("start");
  if (!endRaw) missing.push("end");
  else if (!Number.isFinite(endMs)) invalid.push("end");
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) invalid.push("end");

  const attendees = asEmailList(pick(source, aliases.attendees));
  if (!attendees.ok) invalid.push("attendees");
  else if (attendees.emails.length > MAX_ATTENDEES) invalid.push("attendees");

  const description = asText(pick(source, aliases.description));
  const location = asText(pick(source, aliases.location));

  if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
  const attendeeEmails = attendees.ok ? attendees.emails : [];
  return {
    ok: true,
    payload: {
      toolkit,
      fields: [
        { key: "summary", label: "title", value: title! },
        { key: "start", label: "start", value: startRaw! },
        { key: "end", label: "end", value: endRaw! },
        ...(attendeeEmails.length > 0 ? [{ key: "attendees", label: "attendees", value: attendeeEmails.join(", ") }] : []),
        ...(location ? [{ key: "location", label: "location", value: location }] : []),
        ...(description ? [{ key: "description", label: "description", value: description }] : []),
      ],
      // Only what the payload states. No sendUpdates, no meeting room, no
      // reminder defaults: an absent field stays absent instead of becoming
      // an effect the user never saw on the card.
      arguments: {
        summary: title!,
        start_datetime: startRaw!,
        end_datetime: endRaw!,
        ...(attendeeEmails.length > 0 ? { attendees: attendeeEmails } : {}),
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
      },
    },
  };
}

/** One sentence naming exactly what stopped the write. */
export function describeConnectorWriteRefusal(result: { missing: string[]; invalid: string[] }): string {
  const parts: string[] = [];
  if (result.missing.length > 0) parts.push(`ناقص: ${result.missing.join("، ")}`);
  if (result.invalid.length > 0) parts.push(`غير صالح: ${result.invalid.join("، ")}`);
  return `لم أنفذ الإجراء: بيانات الكتابة ${parts.join(" — ")}.`;
}
