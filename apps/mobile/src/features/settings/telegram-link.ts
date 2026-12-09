import { Linking } from "react-native";
import { supabase } from "../../lib/supabase/client";

/** The bot the app hands off to. The mint call returns the exact URL; this is only the fallback. */
export const TELEGRAM_BOT_HANDLE = "solinassistantbot";

export interface TelegramLinkState {
  linked: boolean;
  username: string | null;
  firstName: string | null;
  linkedAt: string | null;
}

const UNLINKED: TelegramLinkState = { linked: false, username: null, firstName: null, linkedAt: null };

/**
 * Whether this account is already bound to the bot. Reads only the caller's own row through a
 * self-scoped function; `telegram_links` itself keeps its policies closed.
 */
export async function readTelegramLink(): Promise<TelegramLinkState> {
  const { data, error } = await supabase.rpc("suly_telegram_link_self");
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  if (!row) return UNLINKED;
  return {
    linked: Boolean(row.linked),
    username: typeof row.telegram_username === "string" ? row.telegram_username : null,
    firstName: typeof row.telegram_first_name === "string" ? row.telegram_first_name : null,
    linkedAt: typeof row.linked_at === "string" ? row.linked_at : null,
  };
}

export type HandoffOutcome =
  | { kind: "opened"; url: string }
  | { kind: "rate_limited"; retryAfterMinutes: number | null }
  | { kind: "failed"; message: string };

interface FunctionErrorContext {
  status?: number;
  json?: () => Promise<unknown>;
}

/**
 * One tap: ask the bot function for a single-use code, then open Telegram on it. Nothing is typed
 * and no Google round trip happens; the bot binds the account when /start <code> arrives.
 */
export async function mintTelegramHandoff(): Promise<HandoffOutcome> {
  const { data, error } = await supabase.functions.invoke("telegram-webhook/handoff/mint", { body: {} });
  if (error) {
    const context = (error as { context?: FunctionErrorContext }).context;
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = context?.json ? await context.json() : null;
      body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      body = null;
    }
    if (context?.status === 429) {
      const minutes = Number(body?.retry_after_minutes);
      return { kind: "rate_limited", retryAfterMinutes: Number.isFinite(minutes) ? minutes : null };
    }
    return { kind: "failed", message: error.message };
  }
  const url = typeof (data as { url?: unknown } | null)?.url === "string" ? String((data as { url: string }).url) : "";
  if (!url) return { kind: "failed", message: "no_url" };
  await Linking.openURL(url);
  return { kind: "opened", url };
}

/** The bot's own chat, for a person who is already linked: no new code, just the conversation. */
export async function openTelegramChat(): Promise<void> {
  await Linking.openURL(`https://t.me/${TELEGRAM_BOT_HANDLE}`);
}

/** Revokes this account's link. The bot stops recognising the person on its next message. */
export async function unlinkTelegram(): Promise<boolean> {
  const { data, error } = await supabase.rpc("suly_telegram_unlink_self");
  if (error) throw new Error(error.message);
  return Boolean(data);
}
