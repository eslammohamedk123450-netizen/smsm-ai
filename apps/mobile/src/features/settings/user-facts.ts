import { supabase } from "../../lib/supabase/client";

// The facts a person writes about themselves on their account page. The router
// reads exactly these rows to answer as someone who knows them, so every query
// here is filtered by the signed-in user id and the table's RLS policy allows
// the owner's rows only.

export const USER_FACT_MAX_LENGTH = 280;
export const MAX_USER_FACTS = 20;

export type UserFact = { id: string; fact: string; created_at: string };

type SupabaseLike = {
  from: (table: string) => any;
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

function asFact(row: any): UserFact | null {
  if (!row || typeof row.id !== "string" || typeof row.fact !== "string") return null;
  return { id: row.id, fact: row.fact, created_at: typeof row.created_at === "string" ? row.created_at : "" };
}

export async function listUserFacts(userId: string, client: SupabaseLike = supabase): Promise<UserFact[]> {
  if (!userId) return [];
  const { data, error } = await client
    .from("suly_user_facts")
    .select("id,fact,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(MAX_USER_FACTS);
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []).map(asFact).filter((fact): fact is UserFact => fact !== null);
}

export async function addUserFact(userId: string, draft: string, client: SupabaseLike = supabase): Promise<UserFact> {
  const fact = normalizeUserFactDraft(draft);
  if (!fact) throw new Error("EMPTY_FACT");
  if (!userId) throw new Error("MISSING_USER");
  const { data, error } = await client
    .from("suly_user_facts")
    .insert({ user_id: userId, fact })
    .select("id,fact,created_at")
    .single();
  if (error) throw new Error(error.message);
  const saved = asFact(data);
  if (!saved) throw new Error("FACT_NOT_SAVED");
  return saved;
}

export async function deleteUserFact(userId: string, factId: string, client: SupabaseLike = supabase): Promise<void> {
  if (!userId || !factId) throw new Error("MISSING_ID");
  const { error } = await client
    .from("suly_user_facts")
    .delete()
    .eq("user_id", userId)
    .eq("id", factId);
  if (error) throw new Error(error.message);
}
