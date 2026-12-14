import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// `?bundle` on purpose: esm.sh serves the whole supabase-js dependency graph as one module, so a
// cold start pays one download instead of walking ~30 separate module fetches before the first line
// of our own code runs. That walk is what a 73s first call looked like.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1?bundle&target=denonext";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { departmentRequest } from "../_shared/company/department_request.ts";
import { handleCompanyRequest } from "../_shared/company/handler.ts";
import type { DepartmentRunner } from "../_shared/company/handler.ts";

import { queueCompanyParts } from "../_shared/company/queue.ts";
import { readDaybook, writeDaybookOrder } from "../_shared/company/daybook_store.ts";
import { spentToday } from "../_shared/company/spend_store.ts";
import {
  createSchedule,
  listSchedules,
  resumeScheduleById,
  stopScheduleById,
} from "../_shared/company/schedules_store.ts";
import { supabaseCompanyStore } from "../_shared/company/supabase_store.ts";

/**
 * The company endpoint the site's /company/ page talks to.
 *
 * It adds no second way to spend: a department's part is one ordinary agent
 * request through `ai-router`, with the user's own token, so the credits, the
 * tool permissions and the approval cards are the ones that already exist.
 * The company's own work is the roster, the routing, the join and the review.
 *
 * Every read and write is scoped by owner and company together. A person has
 * more than one company, and the id alone is never enough to reach a row: the
 * filter on `user_id` is on every query, not only on the ones that look risky.
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function aiRouterRunner(input: {
  supabaseUrl: string;
  userJwt: string;
}): DepartmentRunner {
  return async ({ company, departmentKey, brief }) => {
    // The department's own capability travels with the brief. Without
    // execution_mode the router runs a legacy turn with no tools at all, which
    // is why every delivery so far was prose: the desk could write and nothing
    // else. The skills are sent as well so the router can honour them once it
    // accepts an allow-list; today it picks tools from the brief itself.
    const body = departmentRequest({ company, departmentKey, brief });
    try {
      const response = await fetch(`${input.supabaseUrl}/functions/v1/ai-router`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${input.userJwt}`,
        },
        body: JSON.stringify(body),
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
      // A turn that used no tool is a gap, not a delivery: the desk wrote prose
      // while its skills sat unused. It still reaches the reviewer, who can see
      // what it was allowed to do and hold it for exactly that reason.
      const toolsRan = Array.isArray(payload?.agent_evidence) && payload.agent_evidence.length > 0;
      const capability = `المهارات المتاحة: ${body.skills.join(", ") || "مفيش"} | اللي اشتغل فعلاً: ${toolsRan ? "أداة" : "كتابة بس"}`;
      return { content: `${content.trim()}\n\n${capability}`, calls: 1, ...(toolsRan ? {} : { error: "prose_only" }) };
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
            store: supabaseCompanyStore(admin, authData.user.id),
            runDepartment: aiRouterRunner({ supabaseUrl, userJwt }),
            // The departments' parts go to the task queue, so the work keeps
            // going after the page closes and the scheduler settles the task.
            queueParts: (queued) => queueCompanyParts(admin, queued),
            writeDaybook: (entry) => writeDaybookOrder(admin, entry),
            readDaybook: (entry) => readDaybook(admin, entry),
            // The day's spend for this company only: the cap is per company, so
            // one company running out does not stop the other.
            spentToday: ({ userId: ownerId, company }) =>
              spentToday(admin, { userId: ownerId, companyId: company.id }),
            // The company's clock, scoped the same way: his id and the
            // company's, together, on every read and every stop.
            schedules: {
              listSchedules: (ownerId, companyId) => listSchedules(admin, { userId: ownerId, companyId }),
              createSchedule: (entry) => createSchedule(admin, entry),
              stopSchedule: (entry) => stopScheduleById(admin, entry),
              resumeSchedule: (entry) => resumeScheduleById(admin, entry),
            },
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
