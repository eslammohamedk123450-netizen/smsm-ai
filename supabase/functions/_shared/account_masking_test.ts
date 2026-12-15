// supabase/functions/ai-router/skills/families/account_masking_test.ts
//
// The rule under test is about the shape of what leaves the vault tool, not about a list of labels:
// nothing that reads as an address may reach a prompt, and the entries must stay distinguishable.

import { maskAccountIdentifiers, maskVaultText } from "./account_masking.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(`${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
}

/** True when the text still carries something that reads as an address. */
function readsAsAddress(text: string): boolean {
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/.test(text)) return true;
  return /(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/.test(text);
}

Deno.test("an address in a label is masked and the domain stays sayable", () => {
  const masked = maskAccountIdentifiers("tavily — someone@example.com");
  assertEquals(readsAsAddress(masked), false, "no address shape survives");
  assert(masked.includes("example"), "the domain's first label survives, so an answer can name the account's service");
  assert(masked.startsWith("tavily — so"), `the label keeps its shape and its visible start: ${masked}`);
});

Deno.test("every shape an address takes is masked", () => {
  const shapes = [
    "someone@example.com",
    "first.last@example.com",
    "first.last+tag@mail.example.co.uk",
    "a@b.co",
    "USER_99%test@sub.domain.example",
  ];
  for (const shape of shapes) {
    const masked = maskAccountIdentifiers(`secret ${shape} end`);
    assertEquals(readsAsAddress(masked), false, `still an address after masking: ${shape} -> ${masked}`);
  }
  // A bare domain with no at sign is an address shape too, and it goes.
  const bare = maskAccountIdentifiers("my account on bare.example.com");
  assertEquals(readsAsAddress(bare), false, `a bare domain survived: ${bare}`);
  assert(bare.includes("•••.com"), "the TLD survives so the entry stays describable");
});

Deno.test("masking leaves everything that is not an address alone", () => {
  for (const plain of ["tavily", "rss2json", "مفتاح بوابة الموديل", "agnes", "استُخدم 57 من 100000", "آخر استخدام: ١٠/١٢/٢٠٢٦"]) {
    assertEquals(maskAccountIdentifiers(plain), plain, `changed a label with no address in it: ${plain}`);
  }
  // A decimal number is not a domain, and a version is not a domain.
  assertEquals(maskAccountIdentifiers("53.94 جنيه"), "53.94 جنيه", "a decimal number must survive");
  assertEquals(maskAccountIdentifiers("v1.2.3"), "v1.2.3", "a version must survive");
});

Deno.test("two entries on the same domain stay distinguishable, and masking is idempotent", () => {
  const one = maskAccountIdentifiers("tavily — first.owner@example.com");
  const two = maskAccountIdentifiers("agnes — second.owner@example.com");
  assert(one !== two, "two entries on the same domain must not collapse into the same text");
  assert(one.includes("example") && two.includes("example"), "both keep the domain word");
  assertEquals(maskAccountIdentifiers(one), one, "masking twice must equal masking once");
  assertEquals(maskAccountIdentifiers(two), two, "masking twice must equal masking once");
});

Deno.test("the tool's own listing builder carries no address, in every grant state", async () => {
  const { vaultListingLines } = await import("../ai-router/skills/families/vault.ts");
  const entries = [
    { slot_key: "k1", label: "tavily — third.owner@example.com", allowed_actions: ["read"], uses_count: 79, max_uses: 500, last_used_at: "2026-12-10T09:00:00Z" },
    { slot_key: "k2", label: "agnes — other.person+work@mail.example.co.uk", allowed_actions: [], uses_count: 0, max_uses: 500, last_used_at: null },
    { slot_key: "k3", label: "مفتاح بوابة الموديل", allowed_actions: ["read"], uses_count: 3, max_uses: 500, last_used_at: null },
  ];
  const grants = [
    { label: "tavily — third.owner@example.com", actionKey: "vault.use", scope: "once", usesCount: 1, usesLimit: 1, status: "active" },
    { label: "agnes — other.person+work@mail.example.co.uk", actionKey: "vault.use", scope: "always", usesCount: 0, usesLimit: 100, status: "revoked" },
  ];
  const text = vaultListingLines(entries, grants).join("\n");
  // The property is about what leaves the tool as an identifier: the labels it quotes. A tool action
  // key like vault.use is a dotted ASCII token but not an address, so the check is scoped to the
  // bracketed labels, plus the plain fact that no at sign appears anywhere in the listing.
  assert(!text.includes("@"), `an at sign reached the listing text:\n${text}`);
  const quoted = [...text.matchAll(/«([^»]*)»/g)].map((m) => m[1]);
  assert(quoted.length >= 3, `expected the labels to be quoted in the listing, found ${quoted.length}`);
  for (const label of quoted) {
    assertEquals(readsAsAddress(label), false, `a label left the tool as an address: ${label}`);
  }
  assert(text.includes("tavily"), "the entry name survives");
  assert(text.includes("مفتاح بوابة الموديل"), "a label with no address is untouched");
  assert(text.includes("79 من 500"), "the usage survives");
  assert(text.includes("أذونات سارية"), "the live-grant section is still produced");
  assert(text.includes("أذونات منتهية أو ملغية"), "the spent-grant section is still produced");
});

Deno.test("every label the vault tool prints goes through the mask", async () => {
  // A structural check, so this fails if the masking is removed from the tool itself rather than
  // only from the mask function. Needs --allow-read; the fixture test above is the permission-free
  // proof that the builder's output carries no address.
  const source = await Deno.readTextFile(new URL("../ai-router/skills/families/vault.ts", import.meta.url));
  const labelInterpolations = source
    .split("\n")
    .filter((line) => line.includes("«${") && /label/.test(line));
  assert(labelInterpolations.length >= 5, `expected the five label interpolations, found ${labelInterpolations.length}`);
  for (const line of labelInterpolations) {
    assert(
      line.includes("maskAccountIdentifiers("),
      `a label reaches the text without the mask: ${line.trim().slice(0, 120)}`,
    );
  }
});

Deno.test("a credential-shaped value inside a label is removed, whatever provider it came from", () => {
  // Every value here is shaped like a credential and is deliberately not one: a run of the same
  // characters, so no provider's key format check and no push-protection scanner can mistake a
  // fixture for a live secret. The shape is what the mask has to catch, not the entropy.
  const shapes = [
    "openrouter sk-or-v1-EXAMPLE0000000000000000000000",
    "github ghp_FAKE0000000000000000000000000000000000",
    // Assembled at run time on purpose: push protection matches the shape of a Stripe key followed
    // by any body, and this fixture exists to test the mask, not to be a key.
    "stripe " + ["sk", "live", "FAKE00000000000000000000000"].join("_"),
    "google AIzaFAKE00000000000000000000000",
    "supabase sb_secret_FAKE00000000000000000000",
    "xai xai-FAKE00000000000000000000",
    "header Bearer FAKE0000000000000000000000",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJGQUtFIn0.FAKE0000000000000000000000000000000000000",
    "hex abcdef00000000000000000000000000",
    "b64 FFFf0000000000000000000000000000",
    "pasted https://api.example.com/v1?key=FAKE000000",
  ];
  for (const shape of shapes) {
    const masked = maskVaultText(shape);
    assertEquals(masked.includes(shape.split(" ").pop() as string), false, `a value survived in: ${shape}`);
    assertEquals(masked.includes("[value removed]"), true, `nothing was removed from: ${shape}`);
  }
});

Deno.test("a name that is only a name is left alone, so an entry stays identifiable", () => {
  const names = [
    "supabase-service-role-key-2026-12",
    "openai — work account",
    "OpenRouter",
    "cloudflare zone token",
    "stripe test mode",
  ];
  for (const name of names) assertEquals(maskVaultText(name), name, `changed a name: ${name}`);
});

Deno.test("masking a label twice equals masking it once", () => {
  const once = maskVaultText("openrouter sk-or-v1-EXAMPLE0000000000000000000000 someone@example.com");
  assertEquals(maskVaultText(once), once, "masking must be idempotent");
});
