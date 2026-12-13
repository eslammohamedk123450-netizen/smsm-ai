/**
 * The Supabase side of the company store, in one place so the page's endpoint
 * and the scheduler read a company the same way.
 *
 * Every query is scoped by owner and company together. A person has more than
 * one company, so the id alone never reaches a row: the owner filter is on the
 * read, not only on the write.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import type { CompanyStore } from "./handler.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/** The roster, keyed on the row it lives in. */
export function rosterOf(row: { roster?: unknown; id?: unknown } | null | undefined): Company | null {
  const roster = row?.roster as Company | undefined;
  if (!roster) return null;
  const id = typeof row?.id === "string" ? row.id : roster.id;
  return id && id !== roster.id ? { ...roster, id } : roster;
}

export function supabaseCompanyStore(
  client: SupabaseClient,
  userId: string,
): CompanyStore {
  return {
    async listCompanies(ownerId) {
      const { data, error } = await client
        .from("companies")
        .select("id,roster")
        .eq("user_id", ownerId)
        .order("updated_at", { ascending: false })
        .limit(50);
      if (error) throw new Error("could not read the companies");
      return (data ?? []).map((row) => rosterOf(row)).filter((company): company is Company => company !== null);
    },
    async loadCompany(ownerId, companyId) {
      let query = client.from("companies").select("id,roster").eq("user_id", ownerId);
      if (companyId) query = query.eq("id", companyId);
      const { data, error } = await query
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("could not read the company");
      return rosterOf(data);
    },
    async saveCompany(ownerId, company) {
      // Creating a company whose name he already has updates that company
      // instead of adding a second row with the same name in the switcher. The
      // row keeps its id, so its tasks and its day book stay attached to it.
      const existing = await client
        .from("companies")
        .select("id")
        .eq("user_id", ownerId)
        .eq("name", company.name)
        .maybeSingle();
      if (existing.error) throw new Error("could not read the company");
      const id = (existing.data?.id as string | undefined) ?? (company.id || crypto.randomUUID());
      const saved: Company = { ...company, id };
      const { error } = await client.from("companies").upsert({
        id,
        user_id: ownerId,
        name: saved.name,
        field: saved.field,
        roster: saved,
        updated_at: new Date().toISOString(),
      }, { onConflict: "id" });
      if (error) throw new Error("could not save the company");
      return saved;
    },
    async listTasks(ownerId, companyId, limit) {
      const { data, error } = await client.from("company_tasks")
        .select("result")
        .eq("user_id", ownerId)
        .eq("company_id", companyId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new Error("could not read the company's tasks");
      return (data ?? []).map((row) => row.result as CompanyTaskResult);
    },
    async saveTask(ownerId, task) {
      const { error } = await client.from("company_tasks").upsert({
        id: task.id,
        user_id: ownerId,
        company_id: task.companyId,
        objective: task.objective,
        status: task.status,
        route: task.route,
        result: task,
      }, { onConflict: "id" });
      if (error) throw new Error("could not save the task");
    },
  };
}
