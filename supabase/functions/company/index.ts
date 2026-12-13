import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { handleCompanyRequest } from "../_shared/company/handler.ts";
import type { CompanyStore, DepartmentRunner } from "../_shared/company/handler.ts";
import type { Company, CompanyTaskResult } from "../_shared/company/types.ts";
import { queueCompanyParts } from "../_shared/company/queue.ts";
import { readDaybook, writeDaybookOrder } from "../_shared/company/daybook_store.ts";

/**
 * The company endpoint the site's /company/ page talks to.
 *
 * It adds no second way to spend: a department's part is one ordinary agent
 * request through `ai-router`, with the user's own token, so the credits, the
 * tool permissions and the approval cards are the ones that already exist.
 * The company's own work is the roster, the routing, the join and the review.
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function supabaseStore(client: ReturnType<typeof createClient>, userId: string): CompanyStore {
  return {
    async loadCompany(ownerId) {
      const { data, error } = await client.from("company_rosters").select("company").eq("user_id", ownerId).maybeSingle();
      if (error) throw new Error("could not read the company");
      return (data?.company as Company | undefined) ?? null;
    },
    async saveCompany(ownerId, company) {
      const { error } = await client.from("company_rosters").upsert({
        user_id: ownerId,
        company,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (error) throw new Error("could not save the company");
    },
    async listTasks(ownerId, limit) {
      const { data, error } = await client.from("company_tasks")
        .select("result").eq("user_id", ownerId)
        .order("created_at", { ascending: false }).limit(limit);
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

function aiRouterRunner(input: {
  supabaseUrl: string;
  userJwt: string;
}): DepartmentRunner {
  return async ({ departmentKey, brief }) => {
    try {
      const response = await fetch(`${input.supabaseUrl}/functions/v1/ai-router`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${input.userJwt}`,
        },
        body: JSON.stringify({ message: brief, feature_key: `company_${departmentKey}` }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        return { content: "", calls: 1, error: `router_${response.status}` };
      }
      const content = payload?.response?.choices?.[0]?.message?.content
        ?? (typeof payload?.answer === "string" ? payload.answer : "");
      if (typeof content !== "string" || !content.trim()) {
        return { content: "", calls: 1, error: "empty_reply" };
      }
      return { content: content.trim(), calls: 1 };
    } catch {
      return { content: "", calls: 0, error: "router_unreachable" };
    }
  };
}

Deno.serve(async (request: Request) => {
  const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
  const preflight = handleCorsPreflight(request, configuredOrigins);
  if (preflight) return preflight;

  let response: Response;
  try {
    if (request.method !== "POST") {
      response = json({ error: "POST required" }, 405);
    } else {
      const supabaseUrl = Deno.env.get("SUPABASE_URL");
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!supabaseUrl || !serviceRoleKey) {
        response = json({ error: "Server configuration is incomplete" }, 500);
      } else {
        const userJwt = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
        const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
        const { data: authData, error: authError } = userJwt
          ? await admin.auth.getUser(userJwt)
          : { data: { user: null }, error: new Error("no token") } as never;
        if (authError || !authData?.user) {
          response = json({ error: "A signed-in user's access token is required." }, 401);
        } else {
          const body = await request.json().catch(() => ({}));
          const result = await handleCompanyRequest({
            body: body as Record<string, unknown>,
            userId: authData.user.id,
            store: supabaseStore(admin, authData.user.id),
            runDepartment: aiRouterRunner({ supabaseUrl, userJwt }),
            // The departments' parts go to the task queue, so the work keeps
            // going after the page closes and the scheduler settles the task.
            queueParts: (queued) => queueCompanyParts(admin, queued),
            writeDaybook: (entry) => writeDaybookOrder(admin, entry),
            readDaybook: (entry) => readDaybook(admin, entry),
          });
          response = json(result.body, result.status);
        }
      }
    }
  } catch {
    response = json({ error: "The company request failed." }, 500);
  }
  return withCors(request, response, configuredOrigins);
});
