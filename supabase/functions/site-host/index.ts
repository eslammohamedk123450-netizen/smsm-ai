// GET /functions/v1/site-host/<slug>
//
// Serves one published page at the address the publishing skill handed the person. Public on
// purpose: a page that only its author can open is not published. Deploy with --no-verify-jwt, and
// note that this is the only public function in the project.
//
// The page bytes are served exactly as they were stored, behind a content policy that forbids
// scripts, forms and anything loaded from outside, so a page cannot act as an application on this
// domain even if something got past the sanitiser. Nothing is cached: taking a page down takes
// effect on the next request.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleSiteRequest, type PageLookup } from "./host.ts";
import { PUBLISHED_SITES_TABLE } from "../_shared/published_sites.ts";

function lookup(): PageLookup {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return async () => null;
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return async (slug: string) => {
    const { data, error } = await supabase
      .from(PUBLISHED_SITES_TABLE)
      .select("html")
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || typeof data.html !== "string") return null;
    return { html: data.html };
  };
}

Deno.serve((request: Request) => handleSiteRequest(request, lookup()));
