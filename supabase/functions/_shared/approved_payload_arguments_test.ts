// supabase/functions/_shared/approved_payload_arguments_test.ts
//
// The one canonical payload module. These cases cover the behaviour the two modules it replaced
// were added for: the value checks that came from connector_write_payload.ts (an address that
// cannot receive, a subject or body past the vendor's limit, too many guests, an end that is not
// after its start) and the vendor-schema mapping that came from composio_argument_mapping.ts
// (a vendor that names the recipient differently, a required property with no approved value, an
// approved field the vendor cannot take, a vendor that publishes no schema at all).

import {
  buildToolArguments,
  checkApprovedPayloadShape,
  prepareApprovedPayload,
} from "./approved_payload_arguments.ts";

function refused(action: string, payload: Record<string, unknown>, reason: string, field?: string): void {
  const check = checkApprovedPayloadShape(action, payload);
  if (check.ok) throw new Error(`${action} accepted a payload it should refuse: ${JSON.stringify(payload)}`);
  if (check.reason !== reason) throw new Error(`expected ${reason}, got ${check.reason} for ${JSON.stringify(payload)}`);
  if (field && check.field !== field) throw new Error(`expected the refusal to name ${field}, got ${check.field}`);
}

function accepted(action: string, payload: Record<string, unknown>): void {
  const check = checkApprovedPayloadShape(action, payload);
  if (!check.ok) throw new Error(`${action} refused a usable payload (${check.reason} ${check.field ?? ""})`);
}

const goodSend = { to: "ahmed@clinic.example", subject: "تأكيد الموعد", body: "أهلاً دكتور أحمد" };

Deno.test("a send with usable values passes", () => {
  accepted("gmail.send", goodSend);
  accepted("gmail.send", { ...goodSend, cc: "a@b.co, c@d.co" });
});

Deno.test("an address that cannot receive is refused by name", () => {
  refused("gmail.send", { ...goodSend, to: "ahmed at clinic" }, "invalid_field_value", "to");
  refused("gmail.send", { ...goodSend, to: "" }, "invalid_field_value", "to");
  refused("gmail.send", { ...goodSend, cc: "not-an-address" }, "invalid_field_value", "cc");
  refused("drive.share", { file_id: "f1", email: "not-an-address", role: "reader" }, "invalid_field_value", "email");
});

Deno.test("a subject or body past the vendor's limit is refused, not truncated", () => {
  refused("gmail.send", { ...goodSend, subject: "س".repeat(401) }, "invalid_field_value", "subject");
  refused("gmail.send", { ...goodSend, body: "ن".repeat(20_001) }, "invalid_field_value", "body");
  accepted("gmail.send", { ...goodSend, subject: "س".repeat(400) });
});

Deno.test("an event that ends before it starts is refused", () => {
  const event = { title: "مراجعة", start: "2026-12-10T10:00:00Z", end: "2026-12-10T09:00:00Z", guests: "sara@example.com" };
  refused("calendar.timed_event", event, "invalid_field_value", "end");
  accepted("calendar.timed_event", { ...event, end: "2026-12-10T11:00:00Z" });
});

Deno.test("an all-day event needs no end, and a timed one does", () => {
  const allDay = { title: "أجازة", start: "2026-12-10", guests: "sara@example.com", all_day: true };
  accepted("calendar.all_day_event", allDay);
  refused("calendar.timed_event", { title: "أجازة", start: "2026-12-10", guests: "sara@example.com" }, "missing_field", "end");
  refused("calendar.all_day_event", { ...allDay, all_day: "yes" }, "invalid_field_value", "all_day");
});

Deno.test("more guests than an event takes is refused, and every guest must be an address", () => {
  const many = Array.from({ length: 51 }, (_, index) => `guest${index}@example.com`);
  refused("calendar.timed_event", { title: "t", start: "2026-12-10T10:00:00Z", end: "2026-12-10T11:00:00Z", guests: many }, "invalid_field_value", "guests");
  refused("calendar.timed_event", { title: "t", start: "2026-12-10T10:00:00Z", end: "2026-12-10T11:00:00Z", guests: "sara" }, "invalid_field_value", "guests");
});

Deno.test("a field the action does not declare is still refused", () => {
  refused("gmail.send", { ...goodSend, bcc_secret: "x@y.co" }, "unknown_field", "bcc_secret");
  refused("gmail.send", { to: "a@b.co", subject: "s" }, "missing_field", "body");
});

Deno.test("the vendor's own property names are reached through the family's declared mapping", () => {
  const schema = {
    type: "object",
    properties: { to: { type: "string" }, subject: { type: "string" }, message_body: { type: "string" } },
    required: ["to", "subject", "message_body"],
  };
  const built = buildToolArguments({ to: "a@b.co", subject: "s", body: "b" }, schema, { to: "to", body: "message_body" });
  if (!built.ok) throw new Error(`expected a mapping, got ${JSON.stringify(built)}`);
  if (built.args.to !== "a@b.co") throw new Error("the recipient must reach the vendor property");
  if (built.args.message_body !== "b") throw new Error("the body must reach the vendor property");
});

Deno.test("a required vendor property with no approved value refuses and names it", () => {
  const schema = { type: "object", properties: { to: { type: "string" }, body: { type: "string" } }, required: ["to", "body"] };
  const built = buildToolArguments({ to: "a@b.co" }, schema);
  if (built.ok) throw new Error("expected a refusal");
  if (built.reason !== "missing_required_argument" || built.field !== "body") {
    throw new Error(`expected the missing vendor property, got ${JSON.stringify(built)}`);
  }
});

Deno.test("an approved field the vendor cannot take refuses instead of being dropped", () => {
  const schema = { type: "object", properties: { to: { type: "string" }, body: { type: "string" } }, required: ["to", "body"] };
  const built = buildToolArguments({ to: "a@b.co", body: "b", bcc_secret: "x@y.co" }, schema);
  if (built.ok) throw new Error("expected a refusal");
  if (built.reason !== "field_not_in_schema" || built.approvedField !== "bcc_secret") {
    throw new Error(`expected the dropped field to be named, got ${JSON.stringify(built)}`);
  }
});

Deno.test("a vendor that publishes no schema refuses", () => {
  const built = buildToolArguments({ to: "a@b.co" }, null);
  if (built.ok) throw new Error("expected a refusal");
  if (built.reason !== "schema_unavailable") throw new Error(`unexpected reason ${built.reason}`);
});

Deno.test("an empty card-only field is dropped, never sent as an empty value", () => {
  const prepared = prepareApprovedPayload("gmail.delete", { message_id: "18f2c9", subject: "  " });
  if (!prepared.ok) throw new Error(`expected the payload to prepare, got ${JSON.stringify(prepared)}`);
  if ("subject" in prepared.payload) throw new Error("an empty card-only field survived into the payload");
  if (!prepared.dropped.includes("subject")) throw new Error("the dropped field was not recorded");
});
