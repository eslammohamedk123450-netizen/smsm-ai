/**
 * The approved payload is the only thing that reaches a write tool.
 *
 * The card shows one object. The vendor's tool declares its own argument names in its published
 * input schema. Nothing in between may invent a value, drop a field the user saw, or pass a
 * property the vendor did not declare. When a required argument has no approved value, the call
 * refuses and names the field: a half-filled request is worse than no request.
 *
 * Field names here are the approved names, the same ones the card shows and the same ones the
 * parity fixtures in canonical_payload.fixtures.json pin.
 */

export interface ApprovedShape {
  readonly required: readonly string[];
  /** Card-only fields: they name the object for the user and never block the action. */
  readonly optional: readonly string[];
  /** Declared value sets. A value outside one refuses and names the field. */
  readonly enums?: Readonly<Record<string, readonly string[]>>;
  /** The effect in the user's words, used in the second confirmation question. */
  readonly effect?: string;
}

/** One action, one shape. There is exactly one payload shape from card to send. */
export const APPROVED_PAYLOAD_SHAPES: Record<string, ApprovedShape> = {
  "gmail.send": { required: ["to", "subject", "body"], optional: ["cc"] },
  "gmail.delete": {
    effect: "أمسح", required: ["message_id"], optional: ["subject"] },
  "drive.share": { required: ["file_id", "email", "role"], optional: [] },
  "drive.delete": {
    effect: "أحذف", required: ["file_id"], optional: ["name"] },
  "drive.permissions": {
    effect: "أغيّر صلاحية",
    required: ["file_id", "email", "role"],
    optional: [],
    enums: { role: ["reader", "commenter", "writer", "remove"] },
  },
  "calendar.timed_event": { required: ["title", "start", "end", "guests"], optional: ["all_day"] },
  "calendar.all_day_event": { required: ["title", "start", "guests", "all_day"], optional: [] },
  "github.commit": { required: ["repo", "branch", "path", "content", "message"], optional: [] },
  "github.issue": { required: ["repo", "title", "body"], optional: [] },
  "github.merge": {
    effect: "أدمج",
    required: ["repo", "pull_number"],
    optional: ["method"],
    enums: { method: ["merge", "squash", "rebase"] },
  },
  "github.fork": {
    effect: "أنشر نسخة من", required: ["repo"], optional: ["organization"] },
};

/** The rule that classified the request names the action; the calendar rules split on all_day. */
export function shapeActionFor(ruleId: string, payload: Record<string, unknown>): string {
  if (ruleId === "calendar.invite" || ruleId === "calendar.create_own") {
    return payload.all_day === true ? "calendar.all_day_event" : "calendar.timed_event";
  }
  return ruleId;
}

export type ShapeCheck =
  | { ok: true }
  | {
    ok: false;
    reason: "unknown_action" | "unknown_field" | "missing_field" | "unknown_field_value" | "invalid_field_value";
    field?: string;
    value?: string;
  };

// ---------------------------------------------------------------------------------------------
// Value checks, folded in from the module this one replaced.
//
// A shape says which fields exist; it does not say whether a value is usable. These are the checks
// the deleted connector_write_payload.ts was added for, kept here so one module owns the payload:
// an address that cannot receive, a subject or body past the vendor's limit, more guests than a
// calendar event takes, an end that is not after its start. Each refusal names the field.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const MAX_SUBJECT = 400;
const MAX_BODY = 20_000;
const MAX_ATTENDEES = 50;

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A single address, or a comma-separated list of them; empty entries are a refusal, not a skip. */
function isAddressList(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parts = value.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length > 0 && parts.every((part) => EMAIL_PATTERN.test(part));
}

function addressListOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => textOf(entry)).filter((entry) => entry.length > 0);
  return textOf(value).split(",").map((part) => part.trim()).filter((part) => part.length > 0);
}

function invalidValue(field: string, value: unknown): ShapeCheck {
  return { ok: false, reason: "invalid_field_value", field, value: String(value).slice(0, 200) };
}

function checkApprovedPayloadValues(action: string, payload: Record<string, unknown>): ShapeCheck {
  if (action === "gmail.send") {
    if (!isAddressList(payload.to)) return invalidValue("to", payload.to);
    if (payload.cc !== undefined && !isAddressList(payload.cc)) return invalidValue("cc", payload.cc);
    const subject = textOf(payload.subject);
    if (!subject) return invalidValue("subject", payload.subject);
    if (subject.length > MAX_SUBJECT) return invalidValue("subject", subject);
    const body = textOf(payload.body);
    if (!body) return invalidValue("body", payload.body);
    if (body.length > MAX_BODY) return invalidValue("body", body);
    return { ok: true };
  }

  if (action === "calendar.timed_event" || action === "calendar.all_day_event") {
    const allDay = payload.all_day;
    if (allDay !== undefined && typeof allDay !== "boolean") return invalidValue("all_day", allDay);
    // No guests is an ordinary event, not an incomplete payload: only the addresses and the count
    // are checked.
    const guests = addressListOf(payload.guests);
    if (guests.length > MAX_ATTENDEES) return invalidValue("guests", `${guests.length} guests`);
    if (!guests.every((guest) => EMAIL_PATTERN.test(guest))) return invalidValue("guests", payload.guests);
    const start = Date.parse(textOf(payload.start));
    if (!Number.isFinite(start)) return invalidValue("start", payload.start);
    if (allDay === true) return { ok: true };
    // A timed event with no end is an incomplete payload, not a smaller one.
    const end = Date.parse(textOf(payload.end));
    if (!Number.isFinite(end)) return invalidValue("end", payload.end);
    if (end <= start) return invalidValue("end", payload.end);
    return { ok: true };
  }

  if (action === "drive.share" || action === "drive.permissions") {
    if (!EMAIL_PATTERN.test(textOf(payload.email))) return invalidValue("email", payload.email);
    return { ok: true };
  }

  return { ok: true };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The payload the card showed must be exactly the shape the action declares. */
export function checkApprovedPayloadShape(action: string, payload: unknown): ShapeCheck {
  const shape = APPROVED_PAYLOAD_SHAPES[action];
  if (!shape) return { ok: false, reason: "unknown_action" };
  if (!isPlainRecord(payload)) return { ok: false, reason: "missing_field" };
  const allowed = new Set([...shape.required, ...shape.optional]);
  for (const field of Object.keys(payload)) {
    if (!allowed.has(field)) return { ok: false, reason: "unknown_field", field };
  }
  for (const field of shape.required) {
    if (!(field in payload) || payload[field] === undefined) {
      return { ok: false, reason: "missing_field", field };
    }
  }
  for (const [field, allowed] of Object.entries(shape.enums ?? {})) {
    const value = payload[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !allowed.includes(value)) {
      return { ok: false, reason: "unknown_field_value", field, value: String(value) };
    }
  }
  return checkApprovedPayloadValues(action, payload);
}

/** A card-only field with nothing in it is dropped, never sent as an empty value. */
function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export type PreparedPayload =
  | { ok: true; payload: Record<string, unknown>; dropped: string[] }
  | {
    ok: false;
    reason: "unknown_action" | "unknown_field" | "missing_field" | "unknown_field_value" | "invalid_field_value";
    field?: string;
    value?: string;
  };

/**
 * Check the card's payload against the shape and return the object that will execute.
 * A missing optional field never blocks the action, and an empty optional field is dropped rather
 * than sent: the card may name the object without the tool ever seeing an empty value.
 */
export function prepareApprovedPayload(action: string, payload: unknown): PreparedPayload {
  const check = checkApprovedPayloadShape(action, payload);
  if (!check.ok) return check;
  const shape = APPROVED_PAYLOAD_SHAPES[action];
  const source = payload as Record<string, unknown>;
  const prepared: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const field of Object.keys(source)) {
    const isOptional = shape.optional.includes(field) && !shape.required.includes(field);
    if (isOptional && isEmptyValue(source[field])) {
      dropped.push(field);
      continue;
    }
    prepared[field] = source[field];
  }
  return { ok: true, payload: prepared, dropped };
}

export type ArgumentBuild =
  | { ok: true; args: Record<string, unknown> }
  | {
    ok: false;
    reason: "schema_unavailable" | "missing_required_argument" | "field_not_in_schema";
    field?: string;
    approvedField?: string;
  };

/**
 * Build the vendor call from the approved payload and the tool's published input schema. The schema
 * is read by the caller, at execution, from the vendor itself: this function carries no table of
 * vendor names, so there is nothing here to be wrong about.
 *
 * A property is filled only when the schema declares it and the approved payload has it. The name is
 * the approved name, unless the family that owns this slug declared a mapping for it (see
 * connector_families/). An approved field with no declared property refuses; a required property the
 * approved payload does not fill refuses. Values are copied untouched: no trimming, no coercion, no
 * default.
 */
export function buildToolArguments(
  approved: unknown,
  inputSchema: unknown,
  fieldMapping: Record<string, string> = {},
): ArgumentBuild {
  if (!isPlainRecord(approved) || Object.keys(approved).length === 0) {
    return { ok: false, reason: "schema_unavailable" };
  }
  const schema = isPlainRecord(inputSchema) ? inputSchema : {};
  const properties = isPlainRecord(schema.properties) ? schema.properties : {};
  const propertyNames = Object.keys(properties);
  if (propertyNames.length === 0) return { ok: false, reason: "schema_unavailable" };
  const requiredNames = Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === "string")
    : [];

  const args: Record<string, unknown> = {};
  for (const approvedField of Object.keys(approved).sort()) {
    // The bridge is a declared per-slug mapping from the family that owns the slug. Without one,
    // the card's name has to be the vendor's name.
    const vendorName = fieldMapping[approvedField] ?? approvedField;
    if (!propertyNames.includes(vendorName)) {
      return { ok: false, reason: "field_not_in_schema", approvedField, field: vendorName };
    }
    args[vendorName] = approved[approvedField];
  }

  for (const requiredName of requiredNames) {
    if (!(requiredName in args)) return { ok: false, reason: "missing_required_argument", field: requiredName };
  }
  return { ok: true, args };
}

function fieldText(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/**
 * The binding string: what the gate compares and the client echoes back, byte for byte.
 * The server builds it, once, from the prepared payload. A string built on the client from its own
 * preview would drift by a separator or a trimmed subject, and every destructive action would then
 * refuse with nobody able to say why. It is deliberately machine-shaped: it is never shown to anyone.
 */
export function objectBindingFor(action: string, payload: Record<string, unknown>): string {
  const text = (field: string) => fieldText(payload, field);
  switch (action) {
    case "gmail.delete":
      return `gmail.delete:${text("message_id")}`;
    case "drive.delete":
      return `drive.delete:${text("file_id")}`;
    case "drive.permissions":
      return `drive.permissions:${text("file_id")}:${text("email")}:${text("role")}`;
    case "github.merge":
      return `github.merge:${text("repo")}#${text("pull_number")}`;
    case "github.fork":
      return `github.fork:${text("repo")}`;
    default:
      return "";
  }
}

/**
 * The display form: the object in the user's words, which is what the question says out loud.
 * It is never compared against anything. A person answers a sentence, not a machine string.
 */
export function objectDisplayFor(action: string, payload: Record<string, unknown>): string {
  const text = (field: string) => fieldText(payload, field);
  switch (action) {
    case "gmail.delete": {
      const subject = text("subject");
      return subject ? `الرسالة «${subject}» (رقم ${text("message_id")})` : `الرسالة رقم ${text("message_id")}`;
    }
    case "drive.delete": {
      const name = text("name");
      return name ? `الملف «${name}» (رقم ${text("file_id")})` : `الملف رقم ${text("file_id")}`;
    }
    case "drive.permissions":
      return `«${text("email")}» على الملف رقم ${text("file_id")}`;
    case "github.merge":
      return `طلب السحب رقم ${text("pull_number")} في ${text("repo")}`;
    case "github.fork":
      return `الريبو ${text("repo")}`;
    default:
      return "";
  }
}

export interface ApprovalPreview {
  /** The payload that will execute: shape-checked, card-only empties dropped. */
  payload: Record<string, unknown>;
  /** The binding string. The gate compares this; the client echoes it back verbatim. */
  object: string;
  /** The object in the user's words. The question says this. Never compared, never echoed as a binding. */
  object_display: string;
  /** The effect in the user's words, from the rule. */
  effect: string;
  /** The question to show, built here so it cannot differ from what the gate compares. */
  question: string;
}

export type PreviewResult =
  | { ok: true; preview: ApprovalPreview }
  | { ok: false; reason: string; field?: string; value?: string };

/**
 * Build the approval preview for one action: the binding string, the display form, the effect and
 * the question, all from the same prepared payload the gate will compare against.
 */
export function buildApprovalPreview(action: string, payload: unknown): PreviewResult {
  const prepared = prepareApprovedPayload(action, payload);
  if (!prepared.ok) return prepared;
  const shape = APPROVED_PAYLOAD_SHAPES[action];
  const effect = shape?.effect ?? "";
  const object = objectBindingFor(action, prepared.payload);
  const object_display = objectDisplayFor(action, prepared.payload);
  return {
    ok: true,
    preview: {
      payload: prepared.payload,
      object,
      object_display,
      effect,
      question: object_display
        ? `متأكد إنك عايزني ${effect} ${object_display}؟ الإجراء ده مش ممكن يترجع، ومحتاج «أيوه» تانية على الاسم ده بالظبط.`
        : "",
    },
  };
}

/**
 * The envelope the client builds from: the preview plus the id the approval is bound to, so
 * everything the client needs arrives in one object instead of being read from two places. The id
 * is the one the client already sends; it is not a secret, it is the binding.
 */
export function previewEnvelope(
  preview: ApprovalPreview,
  requestId: string,
): ApprovalPreview & { request_id: string } {
  return { ...preview, request_id: requestId };
}

/** The refusal, naming the field, in the user's language. */
export function argumentRefusalReply(
  result: { reason: string; field?: string; approvedField?: string; value?: string },
): string {
  if (result.reason === "missing_field") {
    return `الكارت ما كانش فيه قيمة للحقل «${result.field ?? ""}»، فمش هبعت طلب ناقص. كمّل البيانات ووافق من جديد.`;
  }
  if (result.reason === "unknown_field") {
    return `الكارت فيه حقل مش من شكل الطلب («${result.field ?? ""}»)، فمش هبعته. راجع الطلب من جديد.`;
  }
  if (result.reason === "missing_required_argument") {
    return `أداة الخدمة محتاجة الحقل «${result.field ?? ""}»، ومفيش قيمة موافق عليها ليه، فمش هنفّذ الطلب. كمّل البيانات ووافق من جديد.`;
  }
  if (result.reason === "field_not_in_schema") {
    return `الحقل «${result.approvedField ?? ""}» اللي في الكارت مش موجود في أداة الخدمة، فمش هنفّذ الطلب بدل ما أرميه.`;
  }
  if (result.reason === "invalid_field_value") {
    return `القيمة اللي في الحقل «${result.field ?? ""}» مش صالحة للاستخدام، فمش هبعت طلب زي ده. صحّحها ووافق من جديد.`;
  }
  if (result.reason === "unknown_field_value") {
    return `القيمة «${result.value ?? ""}» مش من القيم المسموحة للحقل «${result.field ?? ""}»، فمش هنفّذ الطلب. اختر قيمة من المسموح ووافق من جديد.`;
  }
  if (result.reason === "schema_unavailable") {
    return "مش قادر أتحقق من أسماء الحقول اللي أداة الخدمة بتقبلها، فمش هنفّذ الطلب.";
  }
  return "مش هنفّذ الطلب من غير بيانات موافق عليها كاملة.";
}
