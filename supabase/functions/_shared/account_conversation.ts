/**
 * One conversation per account, whatever door he came through.
 *
 * Telegram, the app and the site are doors. The person behind them is one person, and a conversation
 * that resets when he switches doors is not a conversation - he would have to repeat himself, and she
 * would look like she had forgotten what she said ten minutes ago on the other door.
 *
 * Memory already works this way (`account_memory.ts`, one memory per account). This module makes the
 * transcript match it: every door resolves to the account's one conversation, so history is one list
 * and the door is only how the words arrived.
 *
 * The channel is still recorded, on the message and on the request. It is a label for diagnosis, never
 * a filter: no door is allowed to hide another door's turns from her.
 */

export interface AccountConversation {
  conversationId: string;
  /** Which door opened this conversation first. Recorded for diagnosis only. */
  origin: string;
  created: boolean;
}

interface ConversationRow {
  id: string;
  created_at?: string;
  is_test?: boolean | null;
  title?: string | null;
}

/** Test threads and harness copies must never become the account's real conversation. */
function isRealConversation(row: ConversationRow): boolean {
  if (row.is_test === true) return false;
  const title = (row.title ?? "").toLowerCase();
  if (title.includes("harness")) return false;
  return true;
}

/**
 * The account's one conversation: the oldest real one, created on first use.
 *
 * Oldest rather than newest on purpose. A person's thread is the one that already carries their
 * history; picking the newest would start a fresh conversation every time a door opened one, which is
 * the behaviour this replaces.
 */
export async function resolveAccountConversation(
  supabase: {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: unknown) => {
          order: (column: string, options?: { ascending?: boolean }) => {
            limit: (count: number) => Promise<{ data: ConversationRow[] | null; error: { message: string } | null }>;
          };
        };
      };
      insert: (row: Record<string, unknown>) => {
        select: (columns: string) => {
          single: () => Promise<{ data: ConversationRow | null; error: { message: string } | null }>;
        };
      };
    };
  },
  userId: string,
  origin: string,
): Promise<AccountConversation | null> {
  const { data, error } = await supabase
    .from("suly_conversations")
    .select("id, created_at, is_test, title")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) {
    console.error("Could not read the account's conversations:", error.message);
    return null;
  }
  const existing = (data ?? []).find(isRealConversation);
  if (existing) return { conversationId: existing.id, origin, created: false };

  const { data: created, error: createError } = await supabase
    .from("suly_conversations")
    .insert({ user_id: userId, title: "المحادثة" })
    .select("id")
    .single();
  if (createError || !created) {
    console.error("Could not open the account's conversation:", createError?.message ?? "no row returned");
    return null;
  }
  return { conversationId: created.id, origin, created: true };
}

/**
 * Whether a door may filter history by the channel it came from.
 *
 * Never. The only permitted per-door difference is how the answer is delivered - a card with buttons
 * on Telegram, a rendered page in the app - not which turns she can see or which words she uses.
 */
export function mayFilterHistoryBySurface(): false {
  return false;
}
