// Publishing one page at a public address, and taking it down again.
//
// The page itself is built by the site family and stored privately (suly-media, signed links that
// expire in an hour). Publishing is a different act: the page gets a stable address anybody can
// open. It lives here rather than inside the function so the address, the headers and the slug
// rules are one implementation, used by the host function and by the skill that publishes.

export const PUBLISHED_SITES_TABLE = "published_sites";
export const SITE_HOST_FUNCTION = "site-host";

/** A page is one small document. Anything bigger is not a page, and is refused rather than cut. */
export const PUBLISHED_PAGE_MAX_BYTES = 400_000;
export const PUBLISHED_SLUG_MAX = 60;
/** The path a published page is reached at on the public host. */
export const PUBLISHED_PAGE_PREFIX = "/p";

const SLUG_STRIP = /[^\p{L}\p{N}]+/gu;

/**
 * The address a page gets, taken from its own title so the person can recognise it: Arabic letters
 * are kept as they are, spaces and punctuation become one dash, and a title with nothing usable in
 * it still gets an address.
 */
export function slugFromTitle(title: string): string {
  const cleaned = String(title ?? "")
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(SLUG_STRIP, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PUBLISHED_SLUG_MAX)
    .replace(/-+$/g, "");
  return cleaned || "page";
}

/** The second, third... address for the same title, when the first is already taken. */
export function slugCandidates(base: string, count = 20): string[] {
  const root = slugFromTitle(base);
  return [
    root,
    ...Array.from({ length: count - 1 }, (_, index) => `${root}-${index + 2}`),
  ];
}

/**
 * The public address of a published page: the company's own host and a short path, so the link a
 * person sends carries nothing about how the page is served. One shape, built in one place.
 */
export function publishedSiteUrl(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${PUBLISHED_PAGE_PREFIX}/${
    encodeURIComponent(slug)
  }`;
}

/** The slug a request is asking for, or null when the path names no page. */
export function slugFromPath(pathname: string): string | null {
  // The public host rewrites /p/<slug> onto this function, and some proxies forward the function's
  // own path instead. Both name the same page.
  const candidates = [`${PUBLISHED_PAGE_PREFIX}/`, `/${SITE_HOST_FUNCTION}/`];
  let rest: string | null = null;
  for (const marker of candidates) {
    const at = pathname.indexOf(marker);
    if (at === -1) continue;
    rest = pathname.slice(at + marker.length).replace(/^\/+/, "").replace(
      /\/+$/,
      "",
    );
    break;
  }
  if (rest === null || !rest) return null;
  try {
    const slug = decodeURIComponent(rest).normalize("NFC").toLowerCase();
    return slug.length > 0 && slug.length <= PUBLISHED_SLUG_MAX + 8
      ? slug
      : null;
  } catch {
    return null;
  }
}

/**
 * The headers every published page carries. The page cannot run a script, load anything from
 * outside, or submit a form, even if something got past the sanitiser: the content policy is the
 * second lock, not the first. Nothing is cached, so taking a page down takes effect immediately.
 */
export function publishedPageHeaders(): Record<string, string> {
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy":
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  };
}

export function publishedPageResponse(html: string): Response {
  return new Response(html, { status: 200, headers: publishedPageHeaders() });
}

const NOT_FOUND_PAGE = [
  "<!DOCTYPE html>",
  '<html lang="ar" dir="rtl"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  "<title>الصفحة مش موجودة</title></head>",
  '<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1.2rem;line-height:1.8">',
  '<h1 style="font-size:1.4rem">الصفحة دي مش موجودة</h1>',
  "<p>ممكن يكون العنوان اتغيّر، أو صاحب الصفحة شالها.</p>",
  "</body></html>",
].join("\n");

/** A page that was taken down answers the same way a page that never existed does. */
export function publishedNotFoundResponse(): Response {
  return new Response(NOT_FOUND_PAGE, {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
      "cache-control": "no-store",
    },
  });
}

/** The slug inside what a person was given: the full address, or just its last part. */
export function slugFromAddress(value: string): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      return slugFromPath(new URL(raw).pathname);
    } catch {
      return null;
    }
  }
  const bare = raw.replace(/^\/+|\/+$/g, "");
  if (!bare || bare.length > PUBLISHED_SLUG_MAX + 8) return null;
  try {
    const slug = decodeURIComponent(bare).normalize("NFC").toLowerCase();
    return slug.length > 0 ? slug : null;
  } catch {
    return null;
  }
}

/** A stored page belongs to the person who built it: the path starts with their own id. */
export function isOwnedMediaPath(userId: string, path: string): boolean {
  return Boolean(userId) && typeof path === "string" &&
    path.startsWith(`${userId}/`) && !path.includes("..");
}
