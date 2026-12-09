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
  readonly optional: readonly string[];
}

/** One action, one shape. There is exactly one payload shape from card to send. */
export const APPROVED_PAYLOAD_SHAPES: Record<string, ApprovedShape> = {
  "gmail.send": { required: ["to", "subject", "body"], optional: ["cc"] },
  "drive.share": { required: ["file_id", "email", "role"], optional: [] },
  "drive.delete": { required: ["file_id"], optional: [] },
  "calendar.timed_event": { required: ["title", "start", "end", "guests"], optional: ["all_day"] },
  "calendar.all_day_event": { required: ["title", "start", "guests", "all_day"], optional: [] },
  "github.commit": { required: ["repo", "branch", "path", "content", "message"], optional: [] },
  "github.issue": { required: ["repo", "title", "body"], optional: [] },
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
  | { ok: false; reason: "unknown_action" | "unknown_field" | "missing_field"; field?: string };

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
  return { ok: true };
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
 * A property is filled only when the schema declares it and the approved payload has it, under the
 * same name. An approved field the schema does not declare refuses; a required property the approved
 * payload does not fill refuses. Values are copied untouched: no trimming, no coercion, no default.
 */
export function buildToolArguments(approved: unknown, inputSchema: unknown): ArgumentBuild {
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
    if (!propertyNames.includes(approvedField)) return { ok: false, reason: "field_not_in_schema", approvedField };
    args[approvedField] = approved[approvedField];
  }

  for (const requiredName of requiredNames) {
    if (!(requiredName in args)) return { ok: false, reason: "missing_required_argument", field: requiredName };
  }
  return { ok: true, args };
}

/** The refusal, naming the field, in the user's language. */
export function argumentRefusalReply(result: { reason: string; field?: string; approvedField?: string }): string {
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
  if (result.reason === "schema_unavailable") {
    return "مش قادر أتحقق من أسماء الحقول اللي أداة الخدمة بتقبلها، فمش هنفّذ الطلب.";
  }
  return "مش هنفّذ الطلب من غير بيانات موافق عليها كاملة.";
}
