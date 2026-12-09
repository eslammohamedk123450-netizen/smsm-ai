import {
  describeConnectorWriteRefusal,
  validateConnectorWritePayload,
} from "./connector_write_payload.ts";

function expectOk(toolkit: unknown, raw: unknown) {
  const result = validateConnectorWritePayload(toolkit, raw);
  if (!result.ok) throw new Error(`expected a valid payload, got ${JSON.stringify(result)}`);
  return result.payload;
}

function expectRefusal(toolkit: unknown, raw: unknown, field: string, kind: "missing" | "invalid") {
  const result = validateConnectorWritePayload(toolkit, raw);
  if (result.ok) throw new Error(`expected a refusal for ${field}`);
  const list = kind === "missing" ? result.missing : result.invalid;
  if (!list.includes(field)) throw new Error(`expected ${kind} ${field}, got ${JSON.stringify(result)}`);
  return result;
}

Deno.test("mail: the card fields are the values that will be sent", () => {
  const payload = expectOk("gmail", {
    to: " ahmed@clinic.example ",
    subject: "تأكيد الموعد",
    body: "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥.",
  });
  if (payload.fields[0].value !== "ahmed@clinic.example") throw new Error("recipient should be trimmed, not altered");
  if (payload.arguments.recipient_email !== "ahmed@clinic.example") throw new Error("argument must match the card");
  if (payload.arguments.subject !== "تأكيد الموعد") throw new Error("subject must match the card");
  if (payload.arguments.body !== "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥.") throw new Error("body must keep its line breaks");
  if ("cc" in payload.arguments) throw new Error("cc must not be added when the payload has none");
  // The envelope payload uses the contract's field names, never the vendor's.
  if (JSON.stringify(payload.canonical) !== JSON.stringify({ to: "ahmed@clinic.example", subject: "تأكيد الموعد", body: "أهلاً دكتور أحمد،\nتأكيد لموعد بكرة الساعة ٥." })) {
    throw new Error(`the approved payload must be to/subject/body: ${JSON.stringify(payload.canonical)}`);
  }
  if ("recipient_email" in payload.canonical) throw new Error("vendor argument names must not reach the approval envelope");
});

Deno.test("mail: a missing recipient is a refusal that names it", () => {
  expectRefusal("gmail", { subject: "s", body: "b" }, "recipient", "missing");
  expectRefusal("gmail", { to: "   ", subject: "s", body: "b" }, "recipient", "missing");
});

Deno.test("mail: a missing subject is a refusal that names it", () => {
  expectRefusal("gmail", { to: "a@b.co", body: "b" }, "subject", "missing");
});

Deno.test("mail: a body of only whitespace is a refusal, not an empty send", () => {
  expectRefusal("gmail", { to: "a@b.co", subject: "s", body: "  \n\t " }, "body", "missing");
  expectRefusal("gmail", { to: "a@b.co", subject: "s", body: 42 }, "body", "invalid");
});

Deno.test("mail: an address that is not an address is refused", () => {
  expectRefusal("gmail", { to: "ahmed", subject: "s", body: "b" }, "recipient", "invalid");
  expectRefusal("gmail", { to: "a@b.co", cc: ["ok@b.co", "nope"], subject: "s", body: "b" }, "cc", "invalid");
});

Deno.test("calendar: the payload carries only what the card shows", () => {
  const payload = expectOk("googlecalendar", {
    summary: "مراجعة أسبوعية",
    start: "2026-12-10T10:00:00+02:00",
    end: "2026-12-10T10:30:00+02:00",
    attendees: ["a@example.com"],
  });
  if (payload.arguments.sendUpdates !== undefined) throw new Error("no attendee update emails unless the payload says so");
  if (payload.arguments.add_meet_link !== undefined) throw new Error("no meeting room unless the payload says so");
  if (!Array.isArray(payload.arguments.attendees)) throw new Error("attendees must travel as a list");
  if (!Array.isArray(payload.canonical.guests)) throw new Error("the approved payload names guests, as the contract fixtures do");
  if ("attendees" in payload.canonical) throw new Error("the approved payload must not carry a second name for the same field");
});

Deno.test("calendar: title, start and end are each required by name", () => {
  expectRefusal("googlecalendar", { start: "2026-12-10T10:00:00+02:00", end: "2026-12-10T10:30:00+02:00" }, "title", "missing");
  expectRefusal("googlecalendar", { summary: "s", end: "2026-12-10T10:30:00+02:00" }, "start", "missing");
  expectRefusal("googlecalendar", { summary: "s", start: "2026-12-10T10:00:00+02:00" }, "end", "missing");
});

Deno.test("calendar: an end that is not after the start is refused", () => {
  expectRefusal("googlecalendar", { summary: "s", start: "2026-12-10T10:00:00+02:00", end: "2026-12-10T10:00:00+02:00" }, "end", "invalid");
  expectRefusal("googlecalendar", { summary: "s", start: "not a date", end: "2026-12-10T10:30:00+02:00" }, "start", "invalid");
});

Deno.test("calendar: an attendee that is not an address is refused", () => {
  expectRefusal("googlecalendar", {
    summary: "s",
    start: "2026-12-10T10:00:00+02:00",
    end: "2026-12-10T10:30:00+02:00",
    attendees: ["a@example.com", "أحمد"],
  }, "attendees", "invalid");
});

Deno.test("an unknown toolkit is refused instead of guessed", () => {
  expectRefusal("slack", { to: "a@b.co", subject: "s", body: "b" }, "toolkit", "invalid");
});

Deno.test("the refusal sentence names the fields", () => {
  const result = validateConnectorWritePayload("gmail", { subject: "s" });
  if (result.ok) throw new Error("expected a refusal");
  const sentence = describeConnectorWriteRefusal(result);
  if (!sentence.includes("recipient") || !sentence.includes("body")) throw new Error(`refusal should name both fields: ${sentence}`);
});

Deno.test("drive: a share carries the file, the person and the role", () => {
  const payload = expectOk("googledrive", { file_id: "1AbC", email: "ahmed@example.com", role: "reader" });
  if (JSON.stringify(payload.canonical) !== JSON.stringify({ file_id: "1AbC", email: "ahmed@example.com", role: "reader" })) {
    throw new Error(`share payload: ${JSON.stringify(payload.canonical)}`);
  }
  const deletion = expectOk("googledrive", { file_id: "1AbC" });
  if (JSON.stringify(deletion.canonical) !== JSON.stringify({ file_id: "1AbC" })) throw new Error("a delete carries only the file");
});

Deno.test("drive: a share without a role, or with a role nobody can hold, refuses by name", () => {
  expectRefusal("googledrive", { file_id: "1AbC", email: "a@b.co" }, "role", "missing");
  expectRefusal("googledrive", { file_id: "1AbC", email: "a@b.co", role: "owner" }, "role", "invalid");
  expectRefusal("googledrive", { file_id: "1AbC", email: "not-an-address", role: "reader" }, "email", "invalid");
});

Deno.test("github: a commit needs a branch, and never defaults to the repository default", () => {
  const payload = expectOk("github", { repo: "me/app", branch: "feat/x", path: "a.ts", content: "x", message: "m" });
  if (JSON.stringify(payload.canonical) !== JSON.stringify({ repo: "me/app", branch: "feat/x", path: "a.ts", content: "x", message: "m" })) {
    throw new Error(`commit payload: ${JSON.stringify(payload.canonical)}`);
  }
  expectRefusal("github", { repo: "me/app", path: "a.ts", content: "x", message: "m" }, "branch", "missing");
  expectRefusal("github", { repo: "me/app", branch: "feat/x", content: "x", message: "m" }, "path", "missing");
  expectRefusal("github", { repo: "me/app", branch: "feat/x", path: "a.ts", message: "m" }, "content", "missing");
  expectRefusal("github", { repo: "me/app", branch: "feat/x", path: "a.ts", content: "x" }, "message", "missing");
});

Deno.test("github: an issue carries repo, title and body", () => {
  const payload = expectOk("github", { repo: "me/app", title: "Bug", body: "Steps" });
  if (JSON.stringify(payload.canonical) !== JSON.stringify({ repo: "me/app", title: "Bug", body: "Steps" })) {
    throw new Error(`issue payload: ${JSON.stringify(payload.canonical)}`);
  }
  expectRefusal("github", { repo: "me/app", title: "Bug" }, "body", "missing");
});

Deno.test("calendar: a timed event needs an end; an all-day event does not", () => {
  expectRefusal("googlecalendar", { title: "s", start: "2026-12-10T10:00:00+02:00" }, "end", "missing");
  const allDay = expectOk("googlecalendar", { title: "s", start: "2026-12-10", all_day: true });
  if (allDay.canonical.all_day !== true) throw new Error("an all-day event must say so");
  if ("end" in allDay.canonical) throw new Error("an all-day event carries no end");
  expectRefusal("googlecalendar", { title: "s", start: "2026-12-10", all_day: "yes" }, "all_day", "invalid");
});

Deno.test("calendar: guests are named guests in the approved payload", () => {
  const payload = expectOk("googlecalendar", {
    title: "مراجعة",
    start: "2026-12-10T17:00:00+02:00",
    end: "2026-12-10T17:30:00+02:00",
    guests: ["b@x.com", "a@x.com"],
  });
  if (JSON.stringify(payload.canonical.guests) !== JSON.stringify(["b@x.com", "a@x.com"])) {
    throw new Error("guest order is preserved in the payload; canonicalPayload sorts it at comparison time");
  }
});
