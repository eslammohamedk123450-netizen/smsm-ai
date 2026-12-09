// The name the person set for their account lives in the auth user's metadata.
// The profile row is a cache: it can lag behind, and on a database that is
// missing the profile upsert function it can stay stale forever. So the account
// name is shown first and the row is only a fallback.

export function resolveAccountName(
  metadataFullName: unknown,
  profileFullName: string | null | undefined,
): string | null {
  const fromMetadata = typeof metadataFullName === "string" ? metadataFullName.trim() : "";
  if (fromMetadata) return fromMetadata;
  const fromProfile = typeof profileFullName === "string" ? profileFullName.trim() : "";
  return fromProfile || null;
}
