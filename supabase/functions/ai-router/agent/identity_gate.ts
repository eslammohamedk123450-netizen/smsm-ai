// Who is asking, and whether they may be served at all.
//
// These three reads need nothing from each other - the maintenance switch, the caller's profile and
// the owner row - and they used to run one after another, with the owner row asked for twice: once
// inside the maintenance branch and once below it for `speakerIsOwner`. Measured 22 Dec on v696, the
// identity stage of a turn took 1820ms while the database answered each of these in tens of
// milliseconds; the cost is the round trips, not the queries.
//
// So they are issued together, and the owner row is read once and answers both questions. The order
// of the refusals is unchanged, and it matters: a maintenance read that failed is a 503 before
// anything else is judged, because a service that cannot say whether it is open is not open.

import { isAdmittedProfile } from "../../_shared/admission.ts";
import { sentenceForCode } from "../../_shared/turn_failure.ts";

export interface IdentityReads {
  maintenanceSetting: { value?: unknown } | null;
  maintenanceError: { message?: string | null } | null;
  profile: Record<string, unknown> | null;
  profileError: { message?: string | null } | null;
  ownerRow: { user_id?: string | null } | null;
  ownerError: { message?: string | null } | null;
}

export interface IdentityRefusal {
  status: number;
  error: string;
  code?: string;
}

/** The three reads, issued together. One client call each, and the owner row once. */
export async function readIdentity(supabase: any, userId: string): Promise<IdentityReads> {
  const [maintenance, profile, owner] = await Promise.all([
    supabase.from("system_settings").select("value").eq("key", "maintenance_mode").maybeSingle(),
    supabase.from("suly_profiles").select("is_banned, full_name, admitted_at, gender").eq("id", userId).maybeSingle(),
    supabase.from("suly_admins").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  return {
    maintenanceSetting: maintenance?.data ?? null,
    maintenanceError: maintenance?.error ?? null,
    profile: profile?.data ?? null,
    profileError: profile?.error ?? null,
    ownerRow: owner?.data ?? null,
    ownerError: owner?.error ?? null,
  };
}

/** Null when the caller may be served; the refusal otherwise, in the order the router always used. */
export function identityRefusal(reads: IdentityReads): IdentityRefusal | null {
  // A read that failed is not a read that said no. The owner row is read with the other two now, so
  // its failure has to be caught here as well: without this, an owner whose row could not be read
  // during maintenance was told the service was closed instead of that it could not be checked, and
  // nothing was logged. Same status, same sentence, and each failure keeps its own line.
  if (reads.maintenanceError || reads.ownerError) {
    if (reads.maintenanceError) console.error("Maintenance mode lookup failed:", reads.maintenanceError.message);
    if (reads.ownerError) console.error("Maintenance admin check failed:", reads.ownerError.message);
    return { status: 503, error: "Could not validate service availability." };
  }
  if (reads.maintenanceSetting?.value === "true" && !reads.ownerRow) {
    return { status: 503, error: "الخدمة تحت الصيانة حاليًا. حاول مرة أخرى لاحقًا." };
  }
  if (reads.profileError) {
    console.error("suly_profiles lookup failed:", reads.profileError.message);
    return { status: 500, error: "Could not validate the application account." };
  }
  if (!reads.profile) {
    return { status: 403, error: "Application profile is missing. Sign out and sign in again." };
  }
  if (reads.profile.is_banned) {
    return { status: 403, error: "This account is suspended." };
  }
  // Invite-only, enforced where the keys are spent rather than only in the app shell. An account that
  // signed in with Google and was never invited exists; without this line it could ask the agent
  // anything on his provider keys, and the app's own check would never see it. The bot asks the same
  // question before it writes a link, so a stranger cannot tie a chat to an account either.
  if (!isAdmittedProfile(reads.profile)) {
    return { status: 403, error: sentenceForCode("admission_required"), code: "admission_required" };
  }
  return null;
}
