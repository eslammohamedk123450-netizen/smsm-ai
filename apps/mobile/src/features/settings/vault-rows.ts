/**
 * One saved vault entry, as a row on the account screen.
 *
 * The vault labels are written as "service — account" (for example "tavily — name@example.com"),
 * so the row can show the service on its own line with its own mark, and the account it belongs to
 * underneath. Nothing secret is read here: the list RPC never returns a value.
 */
export interface VaultRowInput {
  slotKey: string;
  label: string;
  description?: string | null;
}

export interface VaultServiceRow {
  slotKey: string;
  service: string;
  account: string | null;
  /** Brand key for ServiceIcon, or "key" when the service has no mark of its own. */
  brand: string;
}

/** Services whose mark this app draws, keyed by the name that appears in the vault label. */
const BRAND_KEYS = new Set([
  "gemini",
  "openrouter",
  "groq",
  "elevenlabs",
  "resend",
  "tavily",
  "serper",
  "exa",
  "firecrawl",
  "deepgram",
  "assemblyai",
  "gladia",
  "speechmatics",
  "pinecone",
  "voyage",
  "imagekit",
  "pixabay",
  "openverse",
  "uptimerobot",
  "betterstack",
  "tigris",
  "veryfi",
  "supadata",
  "rime",
  "speechify",
  "agnes",
  "anoman",
]);

/** "tavily — a@b.com" -> ["tavily", "a@b.com"]; a label with no separator is the service alone. */
function splitLabel(label: string): [string, string | null] {
  const parts = String(label ?? "").split(/\s+[—–-]\s+/u);
  const service = (parts[0] ?? "").trim();
  const account = parts.length > 1 ? parts.slice(1).join(" - ").trim() : "";
  return [service, account.length > 0 ? account : null];
}

/** The brand key for a service name, falling back to a plain key mark. */
export function brandKeyFor(service: string, slotKey = ""): string {
  const candidates = [
    service.toLowerCase().replace(/[^a-z0-9]+/gu, ""),
    slotKey.toLowerCase().replace(/[^a-z0-9]+/gu, ""),
  ];
  for (const candidate of candidates) {
    if (BRAND_KEYS.has(candidate)) return candidate;
    // Slot keys often carry a suffix ("speechify-solina-2"), so try the first segment too.
    const head = candidate.split(/[0-9]/u)[0];
    if (BRAND_KEYS.has(head)) return head;
  }
  const first = slotKey.toLowerCase().split(/[^a-z0-9]+/u).filter(Boolean)[0] ?? "";
  return BRAND_KEYS.has(first) ? first : "key";
}

export function vaultServiceRow(entry: VaultRowInput): VaultServiceRow {
  const [service, account] = splitLabel(entry.label);
  const name = service || entry.slotKey;
  return {
    slotKey: entry.slotKey,
    service: name,
    account: account === "unknown" ? null : account,
    brand: brandKeyFor(name, entry.slotKey),
  };
}
