// The product owner's account id, in one place.
//
// The gateway lane, the failure reporter, the GitHub App registration and the
// Supabase connect flow all need the same id: it names the account whose vault
// holds the platform's own keys. One constant, imported by each of them, so a
// change of account cannot leave one lane pointing at the old one.

export const PLATFORM_OWNER_USER_ID = "f980820b-f59d-453c-9df8-2b9afc695c74";
