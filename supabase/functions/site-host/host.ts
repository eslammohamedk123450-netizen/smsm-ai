// The request half of serving a published page, kept apart from the wiring so a real request can be
// exercised without a database. `index.ts` hands it the lookup; a check hands it a fixed table.
import {
  publishedNotFoundResponse,
  publishedPageResponse,
  slugFromPath,
} from "../_shared/published_sites.ts";

export type PublishedPage = { html: string };
export type PageLookup = (slug: string) => Promise<PublishedPage | null>;

/**
 * A published address answers with the page, and nothing else on this host answers at all. A page
 * that was taken down, and a slug that never existed, get the same 404: the host does not confirm
 * which addresses once existed.
 */
export async function handleSiteRequest(
  request: Request,
  lookup: PageLookup,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed.", {
      status: 405,
      headers: { allow: "GET, HEAD", "cache-control": "no-store" },
    });
  }
  const slug = slugFromPath(new URL(request.url).pathname);
  if (!slug) return publishedNotFoundResponse();
  let page: PublishedPage | null = null;
  try {
    page = await lookup(slug);
  } catch {
    // A database that is not answering is not a page that was taken down. Say the server failed,
    // so a person does not go and republish something that is still there.
    return new Response("The page could not be loaded right now.", {
      status: 503,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  if (!page) return publishedNotFoundResponse();
  return publishedPageResponse(page.html);
}
