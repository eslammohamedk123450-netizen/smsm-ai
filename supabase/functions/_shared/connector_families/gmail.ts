// Gmail: the bridge between the card's field names and this vendor's published property names.
//
// A mapping is declared here, per slug, only after the slug's input schema has been read from the
// toolkit catalog and reviewed. Nothing in this file is inferred from a field's shape or its name,
// and no mapping here applies to any other family or any other slug.
export const FAMILY = "gmail" as const;

export const SLUG_FIELD_MAPPINGS: Record<string, Record<string, string>> = {
  // GMAIL_SEND_MESSAGE publishes to, subject, body and cc under those names, so the card's names
  // are already the vendor's names. An empty mapping is a decision, not an omission.
  GMAIL_SEND_MESSAGE: {},
};
