import { Platform } from "react-native";

/**
 * Where the provider sends the person once they approve a connection.
 *
 * Without this the flow ends on the provider's own page: the in-app browser closes as dismissed,
 * the app never learns it finished, and a row can read "not connected" while the account is in
 * fact linked. The server accepts exactly two shapes (this deep link, and the integrations page on
 * an origin it already trusts) and drops anything else.
 */
export const APP_CONNECT_CALLBACK = "suly-agent-ai://integrations";

/** The page to come back to on the web build, honouring the export's own base path. */
export function webConnectCallback(origin: string, basePath: string, toolkit: string): string {
  const base = basePath.replace(/\/+$/, "");
  return `${origin.replace(/\/+$/, "")}${base}/integrations?connected=${toolkit}`;
}

export function connectCallbackUrl(
  toolkit: string,
  platform: string = Platform.OS,
  origin?: string | null,
  basePath = "",
): string {
  if (platform === "web" && origin) return webConnectCallback(origin, basePath, toolkit);
  return `${APP_CONNECT_CALLBACK}?connected=${toolkit}`;
}

export type ConnectAttempt =
  | { kind: "redirecting" }
  | { kind: "verified"; connected: boolean };

/**
 * What to say after the browser came back. The answer is the account status, never the browser's
 * own report: a session can close as dismissed and still have linked the account, and it can
 * report success for an account the provider has since disabled.
 */
export function connectResultMessage(
  connected: boolean,
  label: string,
  isArabic: boolean,
): { message: string; tone: "success" | "info" } {
  if (connected) {
    return {
      message: isArabic ? `تم ربط ${label}، والمهارات بتاعته اتفتحت.` : `${label} is connected, and its skills are open.`,
      tone: "success",
    };
  }
  return {
    message: isArabic
      ? `لسه ما اتأكدش إن ${label} اتصل. لو كمّلت الخطوات في المتصفح، اضغط تحديث فوق.`
      : `${label} is not confirmed as connected yet. If you finished in the browser, tap refresh above.`,
    tone: "info",
  };
}

/** "0/24" next to the row: how many of a family's skills answer right now. */
export function familyCountLabel(available: number, total: number): string {
  return `${available}/${total}`;
}

/** What the row says under the service name. Never claims a connection the status did not report. */
export function connectRowStateLabel(state: { connected: boolean; busy?: boolean; isArabic: boolean }): string {
  if (state.connected) return state.isArabic ? "متصل" : "Connected";
  if (state.busy) return state.isArabic ? "بنفتح صفحة الربط…" : "Opening the connection page…";
  return state.isArabic ? "غير متصل · اضغط للربط" : "Not connected · tap to connect";
}

/** A connected row opens the screen that manages it; an unconnected row connects on the tap. */
export function connectRowAction(connected: boolean): "manage" | "connect" {
  return connected ? "manage" : "connect";
}

/** The catalog groups skills by family name, which is not always the toolkit name. */
export const FAMILY_FOR_TOOLKIT: Record<string, string> = {
  gmail: "gmail",
  googlecalendar: "calendar",
  googledrive: "drive",
  github: "github",
};
