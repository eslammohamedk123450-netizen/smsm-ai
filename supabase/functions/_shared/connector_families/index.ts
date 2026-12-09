// Per-family, per-slug field mappings: the only place an approved card field may become a vendor
// property name that differs from it.
//
// The card shape is ours. The vendor schema is theirs. The bridge between them is declared in the
// family's own module above, per slug, reviewed and tested. It is never inferred from a name or a
// value, and it is never global: a mapping declared for one slug does not apply to another, and a
// family with no declaration maps nothing.
import { SLUG_FIELD_MAPPINGS as GMAIL } from "./gmail.ts";
import { SLUG_FIELD_MAPPINGS as GOOGLEDRIVE } from "./googledrive.ts";
import { SLUG_FIELD_MAPPINGS as GOOGLECALENDAR } from "./googlecalendar.ts";
import { SLUG_FIELD_MAPPINGS as GITHUB } from "./github.ts";

export const FAMILY_FIELD_MAPPINGS: Record<string, Record<string, Record<string, string>>> = {
  gmail: GMAIL,
  googledrive: GOOGLEDRIVE,
  googlecalendar: GOOGLECALENDAR,
  github: GITHUB,
};

/** The declared mapping for one family and one slug. No declaration means no mapping at all. */
export function fieldMappingForSlug(family: string, slug: string): Record<string, string> {
  const bySlug = FAMILY_FIELD_MAPPINGS[family];
  if (!bySlug || typeof slug !== "string") return {};
  return bySlug[slug.toUpperCase()] ?? {};
}
