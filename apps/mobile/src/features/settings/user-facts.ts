import { supabase } from "../../lib/supabase/client";

// The facts a person writes about themselves on this screen.
//
// They live in the account's one memory now - the same rows the router reads on
// every surface - instead of the separate suly_user_facts table, which this
// screen was the only writer of and which the router stopped reading. The three
// calls below go through the security-definer functions that answer for the
// signed-in account and take no user id at all, so a client can never name
// another account, and what is saved here is what the assistant actually reads.

export const USER_FACT_MAX_LENGTH = 280;
export const MAX_USER_FACTS = 20;

export type UserFact = { id: string; fact: string; created_at: string };

type SupabaseLike = {
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};

export function normalizeUserFactDraft(raw: string): string | null {
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, USER_FACT_MAX_LENGTH).trim() || null;
}

/** A memory row calls its text `content`; this screen calls it a fact. */
function asFact(row: any): UserFact | null {
  if (!row || typeof row.id !== "string") return null;
  const text = typeof row.content === "string"
    ? row.content
    : (typeof row.fact === "string" ? row.fact : "");
  const fact = text.trim();
  if (!fact) return null;
  return { id: row.id, fact, created_at: typeof row.created_at === "string" ? row.created_at : "" };
}

export async function listUserFacts(userId: string, client: SupabaseLike = supabase): Promise<UserFact[]> {
  if (!userId) return [];
  const { data, error } = await client.rpc("suly_memory_list_self", { p_limit: 300 });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : [])
    // Only facts belong on this screen: a preference the assistant learned in the
    // chat, or a task it ran, is a memory but not a line the person wrote here.
    .filter((row: any) => row && row.kind === "fact")
    .map(asFact)
    .filter((fact: UserFact | null): fact is UserFact => fact !== null)
    .sort((a: UserFact, b: UserFact) => a.created_at.localeCompare(b.created_at))
    .slice(0, MAX_USER_FACTS);
}

export async function addUserFact(userId: string, draft: string, client: SupabaseLike = supabase): Promise<UserFact> {
  const fact = normalizeUserFactDraft(draft);
  if (!fact) throw new Error("EMPTY_FACT");
  if (!userId) throw new Error("MISSING_USER");
  const { data, error } = await client.rpc("suly_memory_add_self", { p_content: fact, p_kind: "fact" });
  if (error) throw new Error(error.message);
  const id = typeof data === "string" && data ? data : null;
  if (!id) throw new Error("FACT_NOT_SAVED");
  // Read the row back so the line the screen shows is the row the assistant reads,
  // with the id and the timestamp the store gave it.
  const rows = await listUserFacts(userId, client).catch(() => [] as UserFact[]);
  return rows.find((row) => row.id === id) ?? { id, fact, created_at: "" };
}

export async function deleteUserFact(userId: string, factId: string, client: SupabaseLike = supabase): Promise<void> {
  if (!userId || !factId) throw new Error("MISSING_ID");
  const { data, error } = await client.rpc("suly_memory_delete_self", { p_id: factId });
  if (error) throw new Error(error.message);
  // false means the row was already gone from this account (a second tap, or it was
  // deleted on the memory page first). The person wanted it gone and it is gone.
  if (data !== true && data !== false) throw new Error("FACT_NOT_DELETED");
}
