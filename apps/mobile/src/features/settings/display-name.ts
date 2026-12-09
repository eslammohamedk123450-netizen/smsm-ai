// The name shown for the account: the profile row first, the auth metadata as
// the fallback.
//
// The profile row is the name this person set inside this app, and the profile
// screen is the only surface that can change it (suly_upsert_my_profile). The
// auth metadata is copied once at signup or at an OAuth link from whatever the
// provider held, and no screen here can correct it, so a provider's junk name
// would otherwise be permanent and would be shown ahead of the name the person
// actually chose. When the row is empty (an account that never saved a profile)
// the metadata still supplies the name.

export function resolveAccountName(
  metadataFullName: unknown,
  profileFullName: string | null | undefined,
): string | null {
  // The profile row is the name this person set inside this app, and the only
  // one they can change from it. The auth metadata is written once at signup
  // from whatever the identity provider held, and no screen in this app can
  // correct it, so it is the fallback, never the first choice.
  const fromProfile = typeof profileFullName === "string" ? profileFullName.trim() : "";
  if (fromProfile) return fromProfile;
  const fromMetadata = typeof metadataFullName === "string" ? metadataFullName.trim() : "";
  return fromMetadata || null;
}
