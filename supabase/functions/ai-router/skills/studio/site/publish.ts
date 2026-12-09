// Putting a page on the public address, shared by the two skills that do it: site.publish (publish
// a page that was built earlier) and design.website (build it and publish it in one yes). One
// implementation, so the address, the slug rules and the refusals cannot drift apart.
import {
  PUBLISHED_PAGE_MAX_BYTES,
  PUBLISHED_SITES_TABLE,
  publishedSiteUrl,
  slugCandidates,
} from "../../../../_shared/published_sites.ts";
import type { SkillContext } from "../../types.ts";

/**
 * Where published pages live: the company's own public host, configured on the server. There is
 * deliberately no fallback to the project's own address, because a link a person sends to other
 * people must carry the company's name and nothing else.
 */
export function publishedBaseUrl(): string {
  return (Deno.env.get("PUBLISHED_SITE_BASE_URL") ?? "").trim().replace(
    /\/+$/,
    "",
  );
}

export interface PublishOutcome {
  ok: boolean;
  url?: string;
  slug?: string;
  reason?: string;
  message: string;
}

export const NO_PUBLIC_HOST =
  "الصفحة محفوظة عندك، بس لسه مفيش عنوان عام أنشر عليه. العنوان ده بيتظبط مرة واحدة على السيرفر، وبعدها النشر بيشتغل من غير أي خطوة زايدة.";

/**
 * Writes the row the host function serves. The bytes are stored exactly as they will be served, so
 * the sanitiser must have run before this is called. A taken slug moves to the next candidate; any
 * other database error stops instead of retrying blindly.
 */
export async function publishPage(
  ctx: SkillContext,
  html: string,
  title: string,
): Promise<PublishOutcome> {
  const bytes = new TextEncoder().encode(html);
  if (bytes.byteLength > PUBLISHED_PAGE_MAX_BYTES) {
    return {
      ok: false,
      reason: "page_too_large",
      message: "الصفحة أكبر من الحد اللي ينفع ينشر. اختصرها وبعدين انشرها.",
    };
  }
  const base = publishedBaseUrl();
  if (!base) {
    return { ok: false, reason: "no_public_base", message: NO_PUBLIC_HOST };
  }

  for (const slug of slugCandidates(title)) {
    const inserted = await ctx.supabase
      .from(PUBLISHED_SITES_TABLE)
      .insert({
        slug,
        user_id: ctx.userId,
        title,
        html,
        bytes: bytes.byteLength,
      })
      .select("slug")
      .single();
    if (!inserted.error && inserted.data?.slug) {
      const published = String(inserted.data.slug);
      const url = publishedSiteUrl(base, published);
      return {
        ok: true,
        url,
        slug: published,
        message: `الصفحة بقت على الإنترنت: ${url}`,
      };
    }
    const message = String(inserted.error?.message ?? "");
    if (!/duplicate|23505|already exists/i.test(message)) {
      return {
        ok: false,
        reason: "publish_failed",
        message: "النشر ما تمش على السيرفر. جرّب تاني، ولو اتكرر قولّي.",
      };
    }
  }
  return {
    ok: false,
    reason: "slug_taken",
    message: "مفيش عنوان فاضي للصفحة دي. غيّر عنوانها شوية وجرّب تاني.",
  };
}
