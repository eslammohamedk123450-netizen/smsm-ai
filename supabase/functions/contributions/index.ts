import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// `?bundle` on purpose: esm.sh serves the whole supabase-js dependency graph as one module, so a
// cold start pays one download instead of walking ~30 separate module fetches before the first line
// of our own code runs.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1?bundle&target=denonext";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import {
  MAX_CONTRIBUTION_BYTES,
  candidatesFromListing,
  contentHash,
  contributionDescription,
  contributionName,
  contributionRow,
  draftStoredLine,
  firstHeading,
  readContributionLink,
} from "../_shared/contributions_draft.ts";

/**
 * The contributions endpoint the site's /contributions/ page talks to.
 *
 * The page has been posting here since it shipped and getting 404: the function did not exist in
 * this tree, so the form looked alive and stored nothing. This is the smallest honest write that
 * fits the migration that already exists:
 *
 *   draft  - reads a GitHub link the person pasted, and stores what it actually read as a
 *            `drafted` row: the address, the ref and path, the sha256 of the bytes, the byte count,
 *            and the file's own first paragraph as the description. Nothing is extracted, so
 *            `steps` stays empty and the row never claims to be a working skill.
 *   prove  - refused in plain words. A `proven` row is written only by something that ran the
 *            skill's own test, and nothing in this tree can run one.
 *
 * Every write goes through the same auth as the rest of the product: a signed-in user's access
 * token, resolved by the service role, and the row is stamped with that user id - never with an id
 * the body carries.
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function refusal(code: string, message: string, extra: Record<string, unknown> = {}) {
  return { ok: false, error: code, refusal: { code, message, ...extra } };
}

/** A read of one file, bounded: a link that answers with a video is not a playbook. */
async function readFile(url: string): Promise<{ ok: true; text: string; bytes: Uint8Array } | { ok: false; code: string; message: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "Accept": "text/plain, text/markdown, */*", "User-Agent": "solina-contributions" },
      redirect: "follow",
    });
  } catch {
    return { ok: false, code: "unreachable", message: "مش قادر أوصل للينك ده دلوقتي. جرّب تاني بعد شوية." };
  }
  if (!response.ok) {
    return {
      ok: false,
      code: response.status === 404 ? "not_found" : "unreachable",
      message: response.status === 404
        ? "الملف ده مش موجود على GitHub. اتأكد من اللينك."
        : "GitHub مردّش على اللينك ده دلوقتي. جرّب تاني بعد شوية.",
    };
  }
  // A redirect to anywhere but the two hosts this endpoint reads is not followed into the body: the
  // address came from a page, and a page does not get to point our server at another machine.
  const landed = new URL(response.url);
  if (!["github.com", "www.github.com", "raw.githubusercontent.com"].includes(landed.hostname.toLowerCase())) {
    return { ok: false, code: "not_github", message: "اللينك بيوصل لحاجة مش على GitHub، فمش هقراه." };
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > MAX_CONTRIBUTION_BYTES) {
    return {
      ok: false,
      code: "too_large",
      message: `الملف أكبر من الحد (${Math.round(MAX_CONTRIBUTION_BYTES / 1000)} كيلوبايت).`,
    };
  }
  return { ok: true, text: new TextDecoder().decode(buffer), bytes: buffer };
}

/** A GitHub contents listing, for a repo or a folder link: names the skill files it found. */
async function readListing(url: string): Promise<unknown[] | null> {
  try {
    const response = await fetch(url, {
      headers: { "Accept": "application/vnd.github+json", "User-Agent": "solina-contributions" },
    });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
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
          response = json(refusal("unauthorized", "الجلسة انتهت. اعمل تسجيل دخول تاني."), 401);
        } else {
          const userId = authData.user.id;
          const body = await request.json().catch(() => ({})) as Record<string, unknown>;
          const action = typeof body.action === "string" ? body.action : "";

          if (action === "prove") {
            // Not a refusal of the person's request: a refusal to lie. `proven` means the skill's
            // own test ran and passed, and there is nothing in this tree that can run one.
            response = json(refusal(
              "not_available",
              "الاختبار مش متاح من هنا لسه: المسودة اتحفظت، واختبارها بيتشغّل على السيرفر. مش هقول إنها نجحت قبل ما تشتغل فعلاً.",
            ), 503);
          } else if (action === "draft") {
            const verdict = readContributionLink(String(body.link ?? ""));
            if (!verdict.ok) {
              response = json(refusal(verdict.code, verdict.message), 400);
            } else {
              const link = verdict.link;
              if (link.kind !== "file") {
                // A repo or a folder is a listing. Nothing is stored until a file is chosen, which
                // is what the page's candidate rows are for.
                const entries = await readListing(link.fetchUrl);
                const branch = link.ref.includes("@") ? link.ref.split("@")[1] : "main";
                const slug = link.ref.split("@")[0];
                const candidates = entries
                  ? candidatesFromListing({ slug, branch, entries })
                  : [];
                response = json(refusal(
                  "pick_file",
                  candidates.length
                    ? "اللينك ده مستودع أو فولدر. اختار الملف اللي فيه المهارة:"
                    : "مفيش ملفات مهارات في اللينك ده. افتح الملف نفسه والصق لينكه.",
                  { candidates },
                ), 400);
              } else {
                const read = await readFile(link.fetchUrl);
                if (!read.ok) {
                  response = json(refusal(read.code, read.message), 400);
                } else {
                  const description = contributionDescription(read.text);
                  if (description.length < 10) {
                    response = json(refusal(
                      "unreadable",
                      "الملف مفيهوش وصف يتقرا (أول فقرة منه قصيرة أوي). مش هحفظ مسودة من غير وصف.",
                    ), 400);
                  } else {
                    const row = contributionRow({
                      userId,
                      link,
                      name: contributionName(body.name, link.path, firstHeading(read.text)),
                      description,
                      contentHash: await contentHash(read.bytes),
                      bytes: read.bytes.byteLength,
                    });
                    const { data: stored, error: insertError } = await admin
                      .from("skill_contributions")
                      .insert(row)
                      .select("id,name,description,source_kind,source_url,source_ref,source_path,state,visibility,created_at")
                      .single();
                    if (insertError) {
                      // The unique key is (user_id, content_hash): pasting the same file twice is the
                      // same contribution, not a second one.
                      const duplicate = /duplicate key|unique/i.test(insertError.message);
                      response = json(refusal(
                        duplicate ? "already_added" : "store_failed",
                        duplicate
                          ? "الملف ده اتحفظ عندك قبل كده، فمش هعمل نسخة تانية."
                          : "مقدرتش أحفظ المسودة دلوقتي. جرّب تاني بعد شوية.",
                      ), duplicate ? 409 : 500);
                    } else {
                      const name = String(stored?.name ?? row.name);
                      const bytes = Number(row.bytes);
                      // The one sentence the person reads. It says saved, fetched, not proven - and
                      // never "done", because the skill does not work until its test passes.
                      response = json({
                        ok: true,
                        contribution: stored,
                        state: "drafted",
                        message: draftStoredLine(name, bytes),
                        warnings: [
                          `اتحفظت كمسودة: اللينك اتقرا واتحفظ، والمهارة لسه ما اتجرّبتش. المسودة مش شغالة لحد ما اختبارها ينجح.`,
                        ],
                      });
                    }
                  }
                }
              }
            }
          } else {
            response = json(refusal("bad_action", "الطلب ده مش من المساهمات."), 400);
          }
        }
      }
    }
  } catch {
    response = json(refusal("failed", "الطلب فشل. جرّب تاني بعد شوية."), 500);
  }
  return withCors(request, response, configuredOrigins);
});
