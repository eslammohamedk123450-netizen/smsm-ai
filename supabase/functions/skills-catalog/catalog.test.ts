// The catalog screen must never invent a skill, promise one that cannot run, or hide a blocked one
// without saying why.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildCatalogView, connectionToolkitForNeed, FAMILY_LABELS, type CatalogSkill, type CatalogView } from "./catalog.ts";
import { BLOCKED, CATALOG_ONLY, SKILLS } from "../ai-router/skills/registry.ts";

const REGISTRY = [...SKILLS, ...BLOCKED.map((entry) => entry.skill), ...CATALOG_ONLY];

function rows(view: CatalogView): CatalogSkill[] {
  return view.families.flatMap((family) => family.skills);
}

function row(view: CatalogView, id: string): CatalogSkill {
  const found = rows(view).find((skill) => skill.id === id);
  if (!found) throw new Error(`catalog is missing ${id}`);
  return found;
}

// These tests are about keys and connections, so they run as the paid product: the free-launch
// cost lock has its own test below.
const PAID = { productMode: "paid" as const };
const NOTHING_CONFIGURED = { secretNames: [] as string[], hasVisionModel: false, ...PAID };

Deno.test("every skill in the registry appears exactly once", () => {
  const view = buildCatalogView(NOTHING_CONFIGURED);
  const ids = rows(view).map((skill) => skill.id);
  assertEquals(ids.length, REGISTRY.length);
  assertEquals(new Set(ids).size, REGISTRY.length);
  assertEquals(view.counts.total, REGISTRY.length);
});

Deno.test("every family the registry uses has an Arabic label", () => {
  const view = buildCatalogView(NOTHING_CONFIGURED);
  const labels = new Map(FAMILY_LABELS.map((label) => [label.key, label.labelAr]));
  for (const family of view.families) {
    assertEquals(typeof labels.get(family.key), "string");
    assertEquals(family.labelAr, labels.get(family.key));
  }
});

Deno.test("registered skills that need no key are available with nothing configured", () => {
  const view = buildCatalogView(NOTHING_CONFIGURED);
  for (const skill of rows(view).filter((item) => item.state === "live" && (item.status === "ported" || item.status === "native"))) {
    assertEquals(skill.available, true, `${skill.id} should run without a key`);
    assertEquals(skill.reasonAr, null);
  }
});

Deno.test("a blocked skill is never offered, and says why", () => {
  const view = buildCatalogView({ secretNames: [], hasVisionModel: true, ...PAID });
  for (const skill of rows(view).filter((item) => item.state === "blocked")) {
    assertEquals(skill.available, false, `${skill.id} is blocked by the gate but shown as available`);
    assertEquals((skill.reasonAr ?? "").length > 0, true, `${skill.id} is blocked with no reason`);
    assertEquals(skill.reasonAr?.includes("اختبار"), true, `${skill.id}: the reason does not mention its test`);
  }
  assertEquals(view.counts.blocked, BLOCKED.length);
});

Deno.test("a missing key greys the skill out and says what it needs, never the variable name", () => {
  const view = buildCatalogView({ secretNames: [], hasVisionModel: true, ...PAID });
  const search = row(view, "research.deep_search");
  assertEquals(search.available, false);
  assertEquals(search.reasonAr?.includes("بحث على الويب"), true);
  assertEquals(search.reasonAr?.includes("TAVILY_API_KEY"), false);
  const invoice = row(view, "reading.invoice_extract");
  assertEquals(invoice.reasonAr?.includes("الفواتير"), true);
  assertEquals(invoice.reasonAr?.includes("VERYFI"), false);
  // Registered skills that need nothing, plus the one skill whose only requirement (a vision model)
  // is met here.
  const ported = SKILLS.filter((skill) => skill.status === "ported" || skill.status === "native").length;
  assertEquals(view.counts.available, ported + 1);
  assertEquals(row(view, "reading.ocr").available, true);
  assertEquals(row(view, "reading.invoice_extract").available, false);
});

Deno.test("the same skill is available once its key is configured", () => {
  const view = buildCatalogView({
    secretNames: ["TAVILY_API_KEY", "VERYFI_CLIENT_ID", "VERYFI_API_KEY"],
    hasVisionModel: true,
    ...PAID,
  });
  assertEquals(row(view, "research.deep_search").available, true);
  assertEquals(row(view, "reading.invoice_extract").available, true);
  assertEquals(row(view, "reading.ocr").available, true);
});

Deno.test("a wildcard requirement needs the whole credential set", () => {
  const partial = buildCatalogView({ secretNames: ["VERYFI_CLIENT_ID"], hasVisionModel: true, ...PAID });
  assertEquals(row(partial, "reading.invoice_extract").available, false);
  const both = buildCatalogView({ secretNames: ["VERYFI_CLIENT_ID", "VERYFI_API_KEY"], hasVisionModel: true, ...PAID });
  assertEquals(row(both, "reading.invoice_extract").available, true);
});

Deno.test("a vision requirement follows the model pool", () => {
  const noModel = buildCatalogView({ secretNames: [], hasVisionModel: false, ...PAID });
  assertEquals(row(noModel, "reading.ocr").available, false);
  assertEquals(row(noModel, "reading.ocr").reasonAr?.includes("الصور"), true);
  const unknown = buildCatalogView({ secretNames: [], hasVisionModel: null, ...PAID });
  assertEquals(row(unknown, "reading.ocr").available, false);
});

Deno.test("skills that still need platform work stay unavailable and say why", () => {
  const view = buildCatalogView({
    secretNames: ["TAVILY_API_KEY", "VERYFI_CLIENT_ID", "VERYFI_API_KEY"],
    hasVisionModel: true,
    ...PAID,
  });
  for (const skill of rows(view).filter((item) => item.state === "catalog_only")) {
    assertEquals(skill.available, false, `${skill.id} cannot run yet`);
    assertEquals(typeof skill.reasonAr, "string");
    assertEquals((skill.reasonAr ?? "").length > 0, true);
  }
  for (const skill of rows(view).filter((item) => item.status === "needs_adaptation")) {
    assertEquals(skill.available, false, `${skill.id} cannot run yet`);
  }
});

Deno.test("no row carries a secret value", () => {
  const view = buildCatalogView({ secretNames: ["TAVILY_API_KEY"], hasVisionModel: true, ...PAID });
  const body = JSON.stringify(view);
  assertEquals(body.includes("secretNames"), false);
  assertEquals(body.includes("sk-"), false);
});

Deno.test("a search key held in the vault turns deep search on, with no environment name", () => {
  const view = buildCatalogView({
    secretNames: [],
    hasVisionModel: true,
    vaultEntries: [{ slotKey: "tavily", allowedActions: ["read"] }],
  });
  assertEquals(row(view, "research.deep_search").available, true);
  assertEquals(row(view, "research.deep_search").reasonAr, null);
  const envStyle = buildCatalogView({
    secretNames: [],
    hasVisionModel: true,
    vaultEntries: [{ slotKey: "tavily_api_key", allowedActions: ["search.web"] }],
  });
  assertEquals(row(envStyle, "research.deep_search").available, true);
});

Deno.test("a vault entry that does not allow the action the runner uses does not count", () => {
  const view = buildCatalogView({
    secretNames: [],
    hasVisionModel: true,
    vaultEntries: [{ slotKey: "tavily", allowedActions: ["send.email"] }, { slotKey: "elevenlabs", allowedActions: ["read"] }],
  });
  assertEquals(row(view, "research.deep_search").available, false);
});

Deno.test("a vault key never turns on a skill whose runner reads only the environment", () => {
  const view = buildCatalogView({
    secretNames: [],
    hasVisionModel: true,
    vaultEntries: [{ slotKey: "veryfi", allowedActions: ["read"] }, { slotKey: "veryfi_api_key", allowedActions: ["read"] }],
  });
  assertEquals(row(view, "reading.invoice_extract").available, false);
});

Deno.test("a metered skill is shown locked in the free launch, and a flat one still runs", () => {
  const free = buildCatalogView({
    secretNames: ["TAVILY_API_KEY", "VERYFI_CLIENT_ID", "VERYFI_API_KEY"],
    hasVisionModel: true,
    productMode: "free",
  });
  const ocr = row(free, "reading.ocr");
  assertEquals(ocr.billingMode, "metered");
  assertEquals(ocr.available, false);
  assertEquals(ocr.reasonAr?.includes("النسخة المدفوعة"), true);
  assertEquals(rows(free).some((skill) => skill.id === "reading.ocr"), true);
  // Search is capped, not metered: it stays on in the free tier.
  const search = row(free, "research.deep_search");
  assertEquals(search.billingMode, "flat");
  assertEquals(search.available, true);
});

Deno.test("a connection-gated row carries the toolkit that would turn it on", () => {
  // The screen needs a slug to start the right flow. A row that only carries the sentence cannot be
  // acted on, so every gated row names a toolkit the app can actually connect.
  const view = buildCatalogView({
    productMode: "free",
    secretNames: [],
    hasVisionModel: true,
    connections: {},
    vaultEntries: [],
  });
  const rows = view.families.flatMap((family) => family.skills);
  const gated = rows.filter((skill) => skill.connectionGated);
  assert(gated.length > 0, "the registry has connection-gated skills");
  for (const skill of gated) {
    assert(skill.connectToolkit !== null, `${skill.id} must name the toolkit to connect`);
    assert(
      ["gmail", "googledrive", "googlecalendar", "github"].includes(skill.connectToolkit as string),
      `${skill.id} names a known toolkit, got ${skill.connectToolkit}`,
    );
  }
  for (const skill of rows) {
    if (skill.connectionGated) continue;
    assertEquals(skill.connectToolkit, null, `${skill.id} is not gated on a connection and must not offer one`);
  }
});

Deno.test("a requirement met by a key never offers a connection", () => {
  // A skill gated on a secret can also mention an account in its wording. Connecting an account
  // would not fix it, so the row must not offer the button: a tap that cannot help is worse than
  // no tap.
  const SECRET = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9*]+)+(?![A-Z0-9_])/;
  const view = buildCatalogView({
    productMode: "free",
    secretNames: [],
    hasVisionModel: true,
    connections: {},
    vaultEntries: [],
  });
  for (const skill of view.families.flatMap((family) => family.skills)) {
    if (skill.connectToolkit === null) continue;
    const source = [...SKILLS, ...BLOCKED.map((entry) => entry.skill), ...CATALOG_ONLY].find((entry) => entry.id === skill.id);
    const needs = source?.needs ?? [];
    for (const need of needs) {
      assertEquals(SECRET.test(need), false, `${skill.id} waits on a key ("${need}") and must not offer a connection`);
    }
  }
});

Deno.test("a connected account leaves no row asking for one", () => {
  const view = buildCatalogView({
    productMode: "free",
    secretNames: [],
    hasVisionModel: true,
    connections: { gmail: "connected", github: "connected", googledrive: "connected", googlecalendar: "connected" },
    vaultEntries: [],
  });
  const asking = view.families.flatMap((family) => family.skills).filter((skill) => !skill.available && skill.connectToolkit !== null);
  assertEquals(asking.length, 0, `connected rows must not ask for a connection: ${asking.map((skill) => skill.id).join(",")}`);
});

Deno.test("a requirement that names a key has no connect target, however it is worded", () => {
  // Driven with its own strings, so the guard is proven even on a registry that happens to have no
  // such skill yet. The tree that added a key-gated Supabase skill is exactly where this matters.
  assertEquals(connectionToolkitForNeed("a connected GitHub account"), "github");
  assertEquals(connectionToolkitForNeed("a connected Google Drive account"), "googledrive");
  assertEquals(connectionToolkitForNeed("a connected Supabase account"), null);
  // The discriminating case: the wording names a connectable account AND a key. Only the guard
  // makes this null; without it the row would offer a Gmail connection for a key it needs.
  assertEquals(connectionToolkitForNeed("a connected Gmail account, GMAIL_CLIENT_SECRET"), null);
  assertEquals(connectionToolkitForNeed("a connected Supabase account and SUPABASE_SERVICE_KEY"), null);
  assertEquals(connectionToolkitForNeed("TAVILY_API_KEY to search"), null);
});
