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

export type ConnectorWriteToolkit = "gmail" | "googledrive" | "googlecalendar" | "github";

export type ConnectorWritePayload = {
  toolkit: ConnectorWriteToolkit;
  /** Canonical fields, in the order the card renders them. */
  fields: Array<{ key: string; label: string; value: string }>;
  /**
   * The payload that travels in the approval envelope and is canonicalised by
   * canonicalPayload(). Contract field names only - vendor argument names are
   * produced later, at execution, so they can never leak into what the user
   * approves.
   */
  canonical: Record<string, unknown>;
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
    attendees: ["guests", "attendees", "participants", "invitees"],
    description: ["description", "notes"],
    location: ["location"],
    allDay: ["all_day", "allDay"],
  },
  googledrive: {
    fileId: ["file_id", "fileId", "id"],
    email: ["email", "recipient", "to"],
    role: ["role", "permission"],
  },
  github: {
    repo: ["repo", "repository", "repo_full_name"],
    branch: ["branch", "ref"],
    path: ["path", "file_path"],
    content: ["content", "file_content"],
    message: ["message", "commit_message"],
    title: ["title", "issue_title"],
    body: ["body", "issue_body", "description"],
  },
};

export type ConnectorWriteAction = "send" | "share" | "delete" | "commit" | "issue" | "invite";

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
  if (toolkit !== "gmail" && toolkit !== "googledrive" && toolkit !== "googlecalendar" && toolkit !== "github") {
    return fail([], ["toolkit"]);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fail(toolkit === "gmail" ? ["to", "subject", "body"] : ["toolkit fields"]);
  }
  const source = raw as Record<string, unknown>;
  const aliases = ALIASES[toolkit];
  if (toolkit === "googledrive") return validateDrive(source, aliases);
  if (toolkit === "github") return validateGithub(source, aliases);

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
        canonical: {
          to,
          subject: subject!,
          body: body!,
          ...(cc.ok && cc.emails.length > 0 ? { cc: cc.emails } : {}),
        },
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

  const allDayRaw = pick(source, aliases.allDay);
  const allDay = allDayRaw === true;
  if (allDayRaw !== undefined && typeof allDayRaw !== "boolean") invalid.push("all_day");
  const startRaw = asText(pick(source, aliases.start));
  const endRaw = asText(pick(source, aliases.end));
  const startMs = startRaw ? Date.parse(startRaw) : Number.NaN;
  const endMs = endRaw ? Date.parse(endRaw) : Number.NaN;
  if (!startRaw) missing.push("start");
  else if (!Number.isFinite(startMs)) invalid.push("start");
  // A timed event with no end is an incomplete payload, not a smaller one.
  // An all-day event is the only case where end may be absent.
  if (!endRaw && !allDay) missing.push("end");
  else if (endRaw && !Number.isFinite(endMs)) invalid.push("end");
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
      canonical: {
        title: title!,
        start: startRaw!,
        ...(endRaw ? { end: endRaw } : {}),
        ...(allDay ? { all_day: true } : {}),
        ...(attendeeEmails.length > 0 ? { guests: attendeeEmails } : {}),
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
      },
      arguments: {
        summary: title!,
        start_datetime: startRaw!,
        ...(endRaw ? { end_datetime: endRaw } : {}),
        ...(attendeeEmails.length > 0 ? { attendees: attendeeEmails } : {}),
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
      },
    },
  };
}

function validateDrive(source: Record<string, unknown>, aliases: Record<string, string[]>): ConnectorWriteValidation {
  const missing: string[] = [];
  const invalid: string[] = [];
  const fileId = asText(pick(source, aliases.fileId));
  if (!fileId) missing.push("file_id");
  const emailRaw = pick(source, aliases.email);
  const roleRaw = asText(pick(source, aliases.role));
  const sharing = emailRaw !== undefined && emailRaw !== null;

  if (sharing) {
    const emails = asEmailList(emailRaw);
    if (!emails.ok) invalid.push("email");
    if (!roleRaw) missing.push("role");
    else if (!["reader", "writer", "commenter"].includes(roleRaw)) invalid.push("role");
    if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
    const email = (emails.ok ? emails.emails : []).join(", ");
    return {
      ok: true,
      payload: {
        toolkit: "googledrive",
        fields: [
          { key: "file_id", label: "file", value: fileId! },
          { key: "email", label: "shared with", value: email },
          { key: "role", label: "role", value: roleRaw! },
        ],
        canonical: { file_id: fileId!, email, role: roleRaw! },
        arguments: { file_id: fileId!, email, role: roleRaw! },
      },
    };
  }

  if (roleRaw) missing.push("email");
  if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
  return {
    ok: true,
    payload: {
      toolkit: "googledrive",
      fields: [{ key: "file_id", label: "file", value: fileId! }],
      canonical: { file_id: fileId! },
      arguments: { file_id: fileId! },
    },
  };
}

function validateGithub(source: Record<string, unknown>, aliases: Record<string, string[]>): ConnectorWriteValidation {
  const missing: string[] = [];
  const invalid: string[] = [];
  const repo = asText(pick(source, aliases.repo));
  if (!repo) missing.push("repo");
  const branch = asText(pick(source, aliases.branch));
  const path = asText(pick(source, aliases.path));
  const content = asText(pick(source, aliases.content));
  const message = asText(pick(source, aliases.message));
  const title = asText(pick(source, aliases.title));
  const body = asText(pick(source, aliases.body));

  // A commit is recognised by its own fields. Branch is required and never
  // defaulted: an absent branch must not fall back to the repository default.
  const commitShape = Boolean(branch || path || content || message);
  if (commitShape) {
    if (!branch) missing.push("branch");
    if (!path) missing.push("path");
    if (!content) missing.push("content");
    if (!message) missing.push("message");
    if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
    return {
      ok: true,
      payload: {
        toolkit: "github",
        fields: [
          { key: "repo", label: "repository", value: repo! },
          { key: "branch", label: "branch", value: branch! },
          { key: "path", label: "path", value: path! },
          { key: "content", label: "content", value: content! },
          { key: "message", label: "commit message", value: message! },
        ],
        canonical: { repo: repo!, branch: branch!, path: path!, content: content!, message: message! },
        arguments: { repo: repo!, branch: branch!, path: path!, content: content!, message: message! },
      },
    };
  }

  if (!title) missing.push("title");
  if (!body) missing.push("body");
  if (missing.length > 0 || invalid.length > 0) return fail(missing, invalid);
  return {
    ok: true,
    payload: {
      toolkit: "github",
      fields: [
        { key: "repo", label: "repository", value: repo! },
        { key: "title", label: "title", value: title! },
        { key: "body", label: "body", value: body! },
      ],
      canonical: { repo: repo!, title: title!, body: body! },
      arguments: { repo: repo!, title: title!, body: body! },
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
