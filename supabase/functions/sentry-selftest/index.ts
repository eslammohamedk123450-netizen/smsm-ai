// POST /functions/v1/sentry-selftest - does the error tracker's key really ingest an event?
// See handler.ts. Service role key required; one event, no person's content.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { PLATFORM_OWNER_USER_ID, reportFailure } from "../_shared/error_report.ts";
import { createSelftestHandler } from "./handler.ts";

const client = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

Deno.serve(createSelftestHandler({
  serviceRoleKey: () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  ownerUserId: () => Deno.env.get("SOLINA_OWNER_USER_ID") || PLATFORM_OWNER_USER_ID,
  report: ({ userId, code, service }) => reportFailure({ client, userId, code, service, fetchImpl: fetch }),
}));
