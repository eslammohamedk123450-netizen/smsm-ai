// Reads the facts a person typed on their own account page.
//
// The query is always scoped to the authenticated user id the router resolved
// from the verified token, and the table's RLS policy allows only the owner's
// rows. A missing table (migration not applied yet) degrades to "no facts"
// instead of failing the chat request.

import { MAX_STATED_FACTS } from "./user_identity.ts";

export interface StatedFactRow {
  id: string;
  fact: string;
  created_at?: string | null;
}

export async function loadStatedFactRows(
  supabase: any,
  userId: string,
  limit: number = MAX_STATED_FACTS,
): Promise<StatedFactRow[]> {
  if (!userId) return [];
  const bounded = Math.min(Math.max(1, Math.trunc(limit)), MAX_STATED_FACTS);
  try {
    const { data, error } = await supabase
      .from("suly_user_facts")
      .select("id,fact,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(bounded);
    if (error) throw new Error(error.message);
    return (Array.isArray(data) ? data : [])
      .filter((row: any) => typeof row?.fact === "string" && row.fact.trim().length > 0)
      .map((row: any) => ({ id: String(row.id ?? ""), fact: row.fact as string, created_at: row.created_at ?? null }));
  } catch (error) {
    console.warn("Stated facts are unavailable for this request:", error instanceof Error ? error.message : String(error));
    return [];
  }
}

export async function loadStatedFacts(supabase: any, userId: string): Promise<string[]> {
  const rows = await loadStatedFactRows(supabase, userId);
  return rows.map((row) => row.fact);
}
