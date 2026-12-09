// Google Drive: the bridge between the card's field names and this vendor's published property names.
//
// No Drive write slug is allowlisted by exact name in this codebase yet, so no mapping is declared.
// A Drive write whose schema names a property differently from the card refuses with
// field_not_in_schema until the slug is read, reviewed and declared here.
export const FAMILY = "googledrive" as const;

export const SLUG_FIELD_MAPPINGS: Record<string, Record<string, string>> = {};
