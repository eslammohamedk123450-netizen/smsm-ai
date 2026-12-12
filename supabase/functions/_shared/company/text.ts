/**
 * Small text helpers the roster, the router and the review share.
 *
 * Routing has to survive how people actually type Arabic: hamza forms that are
 * written three ways, a taa marbuta typed as haa, a yaa written without dots,
 * and Latin words mixed into an Arabic sentence. So everything is normalised
 * before it is compared, and nothing is compared on the raw text.
 */

/** FNV-1a: cheap, stable, and enough for an id or a content fingerprint. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** How many letters a string actually has. Used to refuse "!!!" as a company name. */
export function letterCount(text: string): number {
  return (text.match(/\p{L}/gu) ?? []).length;
}

export function firstLine(text: string, limit = 200): string {
  return (text.trim().split("\n")[0] ?? "").trim().slice(0, limit);
}

/** A stable id for a company, so creating the same company twice is the same company. */
export function companyId(name: string, field: string): string {
  return `co_${fingerprint(`${normalizeText(name)}|${normalizeText(field)}`)}`;
}
