// Page reading for the summary and research skills. Plain fetch first; Firecrawl only when a key
// is configured and the plain read came back too thin (JavaScript pages). No key, no fallback.

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CHARS = 12_000;

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function safeHttpUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase();
    if (url.username || url.password || !host) return null;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
    if (/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null;
    if (host.includes(":") || /^\d+(?:\.\d+){3}$/.test(host)) return null;
    return url;
  } catch {
    return null;
  }
}

export async function readPage(url: URL, providedKey?: string): Promise<{ text: string; title: string; source: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; smsm-ai/1.0)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
      },
      signal: controller.signal,
      redirect: "follow",
    });
    if (!response.ok) throw new Error(`page_http_${response.status}`);
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let html = "";
    let bytes = 0;
    if (reader) {
      while (bytes < MAX_BYTES) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => undefined);
    } else {
      html = await response.text();
    }
    const title = (html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)?.[1] ?? "").trim();
    const text = htmlToText(html).slice(0, MAX_CHARS);
    if (text.length >= 400) return { text, title, source: "fetch" };
    const firecrawl = await firecrawlRead(url, providedKey);
    if (firecrawl) return { text: firecrawl.slice(0, MAX_CHARS), title, source: "firecrawl" };
    return { text, title, source: "fetch" };
  } finally {
    clearTimeout(timer);
  }
}

async function firecrawlRead(url: URL, providedKey?: string): Promise<string | null> {
  const key = providedKey ?? Deno.env.get("FIRECRAWL_API_KEY") ?? "";
  if (!key) return null;
  try {
    const response = await fetch("https://api.firecrawl.dev/v1/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ url: url.toString(), formats: ["markdown"], onlyMainContent: true }),
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const markdown = payload?.data?.markdown;
    return typeof markdown === "string" && markdown.trim() ? markdown.trim() : null;
  } catch {
    return null;
  }
}

export async function tavilySearch(query: string, maxResults = 5, providedKey?: string): Promise<Array<{ title: string; url: string; content: string }>> {
  const key = providedKey ?? Deno.env.get("TAVILY_API_KEY") ?? "";
  if (!key) throw new Error("tavily_key_missing");
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, query, max_results: maxResults, search_depth: "basic" }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`tavily_http_${response.status}`);
  const payload = await response.json().catch(() => null);
  const results = Array.isArray(payload?.results) ? payload.results : [];
  return results.map((r: any) => ({ title: String(r.title ?? ""), url: String(r.url ?? ""), content: String(r.content ?? "") }));
}
