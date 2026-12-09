import AsyncStorage from "@react-native-async-storage/async-storage";

import { normalizeInviteCode } from "./invite-link";

/**
 * The code has to survive the Google round trip: the browser leaves the page and comes back on
 * /auth/callback, so it is parked in storage first and spent once the session exists. Storage is a
 * separate module from the link helpers so the pure formatting stays testable without a device.
 */
const PENDING_KEY = "solina.pending_invite_code";

export async function rememberPendingInvite(code: string): Promise<void> {
  try {
    await AsyncStorage.setItem(PENDING_KEY, code);
  } catch {
    // Storage refused. The invite is still on the link the person came from.
  }
}

export async function readPendingInvite(): Promise<string | null> {
  try {
    return normalizeInviteCode(await AsyncStorage.getItem(PENDING_KEY));
  } catch {
    return null;
  }
}

export async function clearPendingInvite(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to clean up.
  }
}
