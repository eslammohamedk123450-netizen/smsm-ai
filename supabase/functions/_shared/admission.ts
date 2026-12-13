// supabase/functions/_shared/admission.ts
//
// The one answer to "was this account admitted by an invite".
//
// `suly_profiles.admitted_at` is the line the database draws, and `suly_accept_invite` is the only
// thing that crosses it. The site asks `suly_am_i_admitted` before it shows a page; the server has to
// ask the same question where the owner's keys are spent, because a client check protects a screen
// and not a key. Two readers, one predicate, so the bot and the router cannot disagree about what
// "admitted" means.

/** True only when the profile row carries an admission time. No row, no time, no admission. */
export function isAdmittedProfile(
  row: { admitted_at?: string | null } | null | undefined,
): boolean {
  if (!row) return false;
  const at = row.admitted_at;
  if (typeof at === "string") return at.trim().length > 0;
  return Boolean(at);
}
