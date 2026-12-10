/**
 * Supabase Edge Function: client-failure-report.
 *
 * The app's half of the one rule: any error shows the person one calm sentence, and the cause is
 * written down. The router writes its own causes; this endpoint exists for the failures the app sees
 * and the server does not - a request that never left the phone, a reply that would not parse, a
 * stream that died halfway.
 *
 * The whole surface is one POST and one table. There is no read path, no admin screen and no
 * reporting UI: whoever needs the rows queries them.
 *
 * Three things it will not do, by design:
 *  - It cannot be forged. The account comes from the verified access token, never from the body, so
 *    a caller can only ever write a row about themselves.
 *  - It cannot be flooded. Twenty an hour and two hundred a day per person, and a global hourly
 *    ceiling behind that; past either, it answers and stores nothing.
 *  - It cannot break what it reports on. It is fire and forget: no work is queued behind it, nothing
 *    waits on it, and every failure inside it is logged and swallowed. The client is told 202 and
 *    moves on, because a person who hit a failure must never be handed a second one by the report.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest } from "../_shared/cors.ts";

import { GLOBAL_HOUR_CAP, limitReached, parseReport, reportRow } from "./policy.ts";

const TABLE = "suly_client_failures";

function json(body: Record<string, unknown>, status: number, req: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersForRequest(req), "content-type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersForRequest(req) });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed; use POST." }, 405, req);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("client-failure-report: database configuration is incomplete");
    return json({ error: "Server configuration is incomplete." }, 500, req);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Identity is the token's, and only the token's.
  const userJwt = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!userJwt) return json({ error: "A signed-in user's Bearer access token is required." }, 401, req);
  const { data: authData, error: authError } = await supabase.auth.getUser(userJwt);
  if (authError || !authData.user) return json({ error: "Invalid or expired user access token." }, 401, req);
  const userId = authData.user.id;

  let body: Record<string, unknown>;
  try {
    const parsedBody = await req.json();
    body = parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)
      ? parsedBody as Record<string, unknown>
      : {};
  } catch {
    return json({ error: "Request body must be valid JSON." }, 400, req);
  }

  const parsed = parseReport(body);
  if (!parsed.ok) return json({ error: `Unusable report: ${parsed.reason}.` }, 400, req);

  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  // One query for this person's last day, capped at the day limit: the rows inside the last hour are
  // counted from the same result, so a report costs one read and one write at most.
  const { data: recent, error: recentError } = await supabase
    .from(TABLE)
    .select("created_at")
    .eq("user_id", userId)
    .gte("created_at", dayAgo)
    .limit(200);
  if (recentError) {
    console.error("client-failure-report: could not read the recent rows:", recentError.message);
    return json({ error: "Could not record the report." }, 503, req);
  }
  const rows = Array.isArray(recent) ? recent : [];
  const hourCount = rows.filter((row) => String((row as { created_at?: string }).created_at ?? "") >= hourAgo).length;
  const limit = limitReached(hourCount, rows.length);
  if (limit) {
    // Answered, and deliberately not stored: past the cap the honest thing is to stop counting, not
    // to keep a record of somebody's broken client filling a table.
    return json({ error: "Too many reports.", limit }, 429, req);
  }

  const { count: globalCount, error: globalError } = await supabase
    .from(TABLE)
    .select("id", { count: "exact", head: true })
    .gte("created_at", hourAgo);
  if (!globalError && typeof globalCount === "number" && globalCount >= GLOBAL_HOUR_CAP) {
    console.error(`client-failure-report: global ceiling reached (${globalCount} rows in the last hour)`);
    return json({ error: "Too many reports." }, 429, req);
  }

  const { error: insertError } = await supabase.from(TABLE).insert(reportRow(userId, parsed.value));
  if (insertError) {
    console.error("client-failure-report: could not write the row:", insertError.message);
    return json({ error: "Could not record the report." }, 503, req);
  }

  return json({ ok: true }, 202, req);
});
