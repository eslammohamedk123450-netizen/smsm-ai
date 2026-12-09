import { mapApprovedArgumentsToSchema } from "./composio_argument_mapping.ts";

const gmailSchema = {
  type: "object",
  properties: {
    recipient_email: { type: "string" },
    subject: { type: "string" },
    body: { type: "string" },
    cc: { type: "array" },
  },
  required: ["recipient_email", "subject", "body"],
};

Deno.test("maps the approved payload onto the vendor's own property names", () => {
  const result = mapApprovedArgumentsToSchema(gmailSchema, {
    recipient_email: "ahmed@clinic.example",
    subject: "تأكيد الموعد",
    body: "أهلاً دكتور أحمد",
  });
  if (!result.ok) throw new Error(`expected a mapping, got ${JSON.stringify(result)}`);
  if (result.args.recipient_email !== "ahmed@clinic.example") throw new Error("recipient must be carried");
  if (result.args.subject !== "تأكيد الموعد") throw new Error("subject must be carried");
  if (result.args.body !== "أهلاً دكتور أحمد") throw new Error("body must be carried");
});

Deno.test("adapts to a vendor that names the recipient differently", () => {
  const result = mapApprovedArgumentsToSchema({
    type: "object",
    properties: { to: { type: "string" }, subject: { type: "string" }, message_body: { type: "string" } },
    required: ["to", "subject", "message_body"],
  }, { recipient_email: "a@b.co", subject: "s", body: "b" });
  if (!result.ok) throw new Error(`expected a mapping, got ${JSON.stringify(result)}`);
  if (result.args.to !== "a@b.co") throw new Error("recipient must reach the vendor property");
  if (result.args.message_body !== "b") throw new Error("body must reach the vendor property");
});

Deno.test("refuses when a required vendor property has no approved value", () => {
  const result = mapApprovedArgumentsToSchema(gmailSchema, { recipient_email: "a@b.co", subject: "s" });
  if (result.ok) throw new Error("expected a refusal");
  if (!result.missing.includes("body")) throw new Error(`expected the missing vendor property, got ${JSON.stringify(result)}`);
});

Deno.test("refuses rather than dropping an approved field the vendor cannot take", () => {
  const result = mapApprovedArgumentsToSchema({
    type: "object",
    properties: { recipient_email: { type: "string" }, subject: { type: "string" }, body: { type: "string" } },
    required: ["recipient_email", "subject", "body"],
  }, { recipient_email: "a@b.co", subject: "s", body: "b", bcc_secret: "x@y.co" });
  if (result.ok) throw new Error("expected a refusal");
  if (!result.unmapped.includes("bcc_secret")) throw new Error(`expected the dropped field to be named, got ${JSON.stringify(result)}`);
});

Deno.test("refuses when the vendor publishes no schema at all", () => {
  const result = mapApprovedArgumentsToSchema(null, { recipient_email: "a@b.co" });
  if (result.ok) throw new Error("expected a refusal");
});
