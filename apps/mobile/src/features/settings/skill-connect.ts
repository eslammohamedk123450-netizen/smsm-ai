// What a greyed-out skill row offers the person, if anything.
//
// A row that says «وصّل حسابك» and has nowhere to tap is worse than no row at all: it tells him what
// is wrong and leaves him holding it. This decides the tap, and nothing else - the screen renders it,
// the integration service starts it, and the catalog decides whether the row needs one.
import type { CatalogSkill } from "./skills-catalog";

export type ConnectToolkit = "gmail" | "googledrive" | "googlecalendar" | "github";

export interface ConnectTarget {
  toolkit: ConnectToolkit;
  /** The service, in the person's language, so the button says which account it opens. */
  label: string;
  /** The button itself. */
  action: string;
}

const SERVICES: Record<ConnectToolkit, { ar: string; en: string }> = {
  gmail: { ar: "جيميل", en: "Gmail" },
  googledrive: { ar: "جوجل درايف", en: "Google Drive" },
  googlecalendar: { ar: "تقويم جوجل", en: "Google Calendar" },
  github: { ar: "GitHub", en: "GitHub" },
};

function isConnectToolkit(value: string): value is ConnectToolkit {
  return Object.hasOwn(SERVICES, value);
}

/**
 * The connect action for one row, or null when the row must not offer one.
 *
 * Only an unavailable row that names a toolkit gets a button. A row that is available needs nothing,
 * and a row waiting on a key or on platform work is not fixed by connecting an account, so offering
 * a connection there would send him to the wrong screen.
 */
export function connectTargetFor(
  skill: Pick<CatalogSkill, "available" | "connectToolkit">,
  isArabic: boolean,
): ConnectTarget | null {
  if (skill.available) return null;
  const toolkit = skill.connectToolkit;
  if (!toolkit || !isConnectToolkit(toolkit)) return null;
  return {
    toolkit,
    label: isArabic ? SERVICES[toolkit].ar : SERVICES[toolkit].en,
    action: isArabic ? "وصّل حسابك" : "Connect your account",
  };
}

/**
 * What to say when the connection flow comes back. The catalog is re-read before this is called, so
 * the words match what the screen is about to show rather than what we hoped happened.
 */
export function connectOutcomeMessage(connected: boolean, target: ConnectTarget, isArabic: boolean): string {
  if (connected) {
    return isArabic
      ? `تم ربط ${target.label}. المهارات اللي كانت مقفولة بقت متاحة.`
      : `${target.label} is connected. The skills that were locked are available now.`;
  }
  return isArabic
    ? `رجعت من صفحة ${target.label} من غير تأكيد الاتصال. جرّب تاني، ولو اتكرر راجع شاشة التطبيقات المتصلة.`
    : `The ${target.label} page came back without a confirmed connection. Try again, and check the connected apps screen if it repeats.`;
}
