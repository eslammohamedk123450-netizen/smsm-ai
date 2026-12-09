import { supabase } from "../../lib/supabase/client";

/**
 * Whether this account was admitted by an invite. Signup is invite-only, so an account that signed
 * in through Google without one exists but is opened to nothing.
 *
 * `null` means the question could not be asked (offline, a transient failure). That is not a "no":
 * a network blip must never lock a legitimate person out of their own account.
 */
export async function readAdmission(): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("suly_am_i_admitted");
  if (error) return null;
  return data === true;
}
