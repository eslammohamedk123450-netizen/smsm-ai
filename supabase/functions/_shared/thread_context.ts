// The thread that moved to another surface.
//
// Measured on 17 Dec on a throwaway account: a project started in one conversation, and a question in
// a second conversation about «فين وصلنا في المشروع؟» was answered from something else entirely - the
// conversation had no idea the first one existed. The memory carries facts; nothing carried the
// thread. That is what this block is for: the last thing he said in his other conversations, in his
// own words.
//
// Four rules shape it, and each one is a fact rather than a judgement:
//   * The last message, not a summary. A summary needs a model, and a model summarising is a model
//     that can get it wrong; his last sentence is already true and costs nothing.
//   * The newest three conversations on the account, the current one first. No decision about whether
//     this turn is "a continuation" or "a new topic" is made here, because that decision would be a
//     guess about his words. The order is the fact.
//   * The name and the last thing he said outrank everything. When the block is too long it is the
//     oldest conversations that go, never the newest.
//   * A read that fails returns nothing, never a claim. A turn without this block is a turn without
//     the thread, which is what every turn had before today.

export interface ThreadRow {
  conversationId: string;
  title: string | null;
  lastMessage: string;
}

/** How many conversations the block carries, and how much of each. */
export const THREAD_CONVERSATIONS = 3;
const MESSAGE_CHARS = 160;
const TITLE_CHARS = 40;
export const THREAD_MAX_CHARS = 700;

function clean(value: unknown, max: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * The last thing he said in his newest conversations, current conversation first.
 *
 * One query for the conversations and one for their messages: the block runs on every turn, so it is
 * two reads and never one per conversation.
 */
export async function readRecentThreads(
  client: any,
  input: { userId: string; conversationId?: string | null; limit?: number },
): Promise<ThreadRow[]> {
  const limit = Math.min(THREAD_CONVERSATIONS, Math.max(1, Math.trunc(input.limit ?? THREAD_CONVERSATIONS)));
  if (!input.userId) return [];
  try {
    const { data: conversations, error } = await client
      .from("suly_conversations")
      .select("id,title,updated_at")
      .eq("user_id", input.userId)
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(conversations) || conversations.length < 2) return [];
    const ids = conversations.map((row: { id?: unknown }) => String(row?.id ?? "")).filter((id: string) => id.length > 0);
    if (ids.length < 2) return [];

    const { data: messages, error: messageError } = await client
      .from("suly_messages")
      .select("conversation_id,content,created_at,role")
      .eq("user_id", input.userId)
      .eq("role", "user")
      .in("conversation_id", ids)
      .order("created_at", { ascending: false })
      .limit(limit * 8);
    if (messageError || !Array.isArray(messages)) return [];

    const lastByConversation = new Map<string, string>();
    for (const row of messages as { conversation_id?: unknown; content?: unknown }[]) {
      const id = String(row?.conversation_id ?? "");
      if (!id || lastByConversation.has(id)) continue;
      const content = clean(row?.content, MESSAGE_CHARS);
      if (content.length > 0) lastByConversation.set(id, content);
    }

    const rows: ThreadRow[] = [];
    for (const row of conversations as { id?: unknown; title?: unknown }[]) {
      const id = String(row?.id ?? "");
      const lastMessage = lastByConversation.get(id);
      if (!id || !lastMessage) continue;
      rows.push({ conversationId: id, title: clean(row?.title, TITLE_CHARS) || null, lastMessage });
    }
    // The current conversation first, the rest in the order the account's own recency put them in.
    const current = String(input.conversationId ?? "");
    rows.sort((a, b) => (a.conversationId === current ? -1 : 0) - (b.conversationId === current ? -1 : 0));
    return rows;
  } catch {
    return [];
  }
}

/**
 * The block, or null when there is no second conversation to tell him about.
 *
 * A single conversation is not a thread that moved: the turn already carries its own history, and a
 * block repeating it would be paid for on every turn to say nothing new.
 */
export function buildThreadBlock(rows: ThreadRow[], currentConversationId?: string | null): string | null {
  if (!Array.isArray(rows) || rows.length < 2) return null;
  const current = String(currentConversationId ?? "");
  const lines: string[] = [];
  for (const row of rows) {
    if (!row.lastMessage) continue;
    const name = row.title ? `«${row.title}»` : "محادثة من غير عنوان";
    const where = row.conversationId === current ? `${name} (المحادثة دي)` : name;
    lines.push(`- ${where}: «${row.lastMessage}»`);
  }
  if (lines.length < 2) return null;
  const header = "[المواضيع] آخر حاجة قالها في كل محادثة على حسابه، الأحدث الأول. دي كلامه هو في محادثة تانية، استخدميه تعرفي هو كان فين، ومتنطقيش بيه من غير مناسبة:";
  let block = [header, ...lines].join("\n");
  // Too long: the oldest conversation goes, never the newest, because the newest is where he is.
  while (block.length > THREAD_MAX_CHARS && lines.length > 2) {
    lines.pop();
    block = [header, ...lines].join("\n");
  }
  return block.length > THREAD_MAX_CHARS ? block.slice(0, THREAD_MAX_CHARS - 1).trimEnd() + "…" : block;
}
