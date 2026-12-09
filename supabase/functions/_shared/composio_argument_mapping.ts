/**
 * Map the approved payload onto the vendor tool's own argument schema.
 *
 * The card shows fields the user approved. The vendor expects the argument
 * names it declares. This module bridges the two without guessing: it reads
 * the schema the vendor publishes, fills only properties that schema declares,
 * and refuses when a required vendor property has no approved value or when an
 * approved value would be dropped. A dropped field is a change the user did
 * not approve, so it stops the write instead of being silently discarded.
 */

export type ArgumentSchema = {
  type?: string;
  properties?: Record<string, { type?: string }>;
  required?: string[];
};

export type ArgumentMapping =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; missing: string[]; unmapped: string[] };

/** Approved field name -> vendor property names it may satisfy. */
const FIELD_TO_PROPERTY: Record<string, string[]> = {
  recipient_email: ["recipient_email", "to", "recipient", "recipients", "to_email", "recipient_emails"],
  subject: ["subject"],
  body: ["body", "message_body", "message", "body_text", "text"],
  cc: ["cc", "bcc"],
};

function normalize(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function propertyFor(field: string, properties: string[]): string | null {
  const candidates = FIELD_TO_PROPERTY[field];
  if (!candidates) return null;
  const byNormalized = new Map(properties.map((property) => [normalize(property), property]));
  for (const candidate of candidates) {
    const match = byNormalized.get(normalize(candidate));
    if (match) return match;
  }
  return null;
}

export function mapApprovedArgumentsToSchema(
  schema: ArgumentSchema | null | undefined,
  approved: Record<string, unknown>,
): ArgumentMapping {
  if (!schema || typeof schema !== "object" || !schema.properties) {
    return { ok: false, missing: [], unmapped: Object.keys(approved) };
  }
  const properties = Object.keys(schema.properties);
  const args: Record<string, unknown> = {};
  const unmapped: string[] = [];

  for (const [field, value] of Object.entries(approved)) {
    if (value === undefined) continue;
    const property = propertyFor(field, properties);
    if (!property) {
      unmapped.push(field);
      continue;
    }
    args[property] = value;
  }

  const missing: string[] = [];
  for (const required of schema.required ?? []) {
    if (!(required in args)) missing.push(required);
  }

  if (missing.length > 0 || unmapped.length > 0) return { ok: false, missing, unmapped };
  return { ok: true, args };
}
