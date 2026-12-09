// Whether the name an account shows is plausible as a person's name.
//
// The name can arrive from an identity provider and this app cannot correct it
// from the provider side, so the profile screen has to say plainly when the
// string it will greet someone with is not a name at all. A warning on a fixed
// list of default words misses the real cases: a provider's junk name, a name
// typed on the wrong keyboard layout, or an account created with a handle.

const DEFAULT_NAMES = ["admin", "administrator", "user", "test", "guest", "مستخدم", "زائر"];

// Letters and marks in any script, plus the few separators a name uses: space,
// hyphen, a straight apostrophe and a dot for initials. Everything else (digits,
// curly quotes, symbols, keyboard noise) makes the string not a name.
const NAME_CHARACTERS = /^[\p{L}\p{M} '.\-]+$/u;

export type DisplayNameIssue = "empty" | "default" | "implausible";

export function checkDisplayName(value: string | null | undefined): DisplayNameIssue | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "empty";
  if (DEFAULT_NAMES.includes(trimmed.toLowerCase())) return "default";
  if (trimmed.length > 60) return "implausible";
  if (!NAME_CHARACTERS.test(trimmed)) return "implausible";
  const letters = trimmed.replace(/[^\p{L}\p{M}]/gu, "");
  if (letters.length < 2) return "implausible";
  if (/\s{2,}/.test(trimmed)) return "implausible";
  return null;
}
