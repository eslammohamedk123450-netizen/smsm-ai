// The catalog screen must never invent a skill, promise one that cannot run, or hide a blocked one
// without saying why.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildCatalogView, connectionToolkitForNeed, FAMILY_LABELS, requiredConnectionToolkits, type CatalogSkill, type CatalogView } from "./catalog.ts";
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
  // The invariant, not a list: a gated row names exactly the toolkit its own requirement names.
  // A hardcoded set here would go stale the moment the product connects a new service, and a row
  // with a sentence but no slug cannot be acted on at all.
  const view = buildCatalogView({
    productMode: "free",
    secretNames: [],
    hasVisionModel: true,
    connections: {},
    vaultEntries: [],
  });
  const sources = new Map(
    [...SKILLS, ...BLOCKED.map((entry) => entry.skill), ...CATALOG_ONLY].map((skill) => [skill.id, skill]),
  );
  const gated = view.families.flatMap((family) => family.skills).filter((skill) => skill.connectionGated);
  assert(gated.length > 0, "the registry has connection-gated skills");
  for (const skill of gated) {
    const needs = sources.get(skill.id)?.needs ?? [];
    const expected = needs.map(connectionToolkitForNeed).find((toolkit) => toolkit !== null) ?? null;
    assertEquals(skill.connectToolkit, expected, `${skill.id} must name the toolkit its requirement names`);
    assert(skill.connectToolkit !== null, `${skill.id} is gated on a connection and must name it`);
  }
  for (const skill of view.families.flatMap((family) => family.skills)) {
    if (skill.connectionGated) continue;
    assertEquals(skill.connectToolkit, null, `${skill.id} is not gated on a connection and must not offer one`);
  }
});

Deno.test("a requirement met by a key never offers a connection", () => {
  // Driven with its own strings, so the guard is proven whatever the registry happens to hold. The
  // discriminating case names a connectable account and a key: without the guard it would offer a
  // Gmail connection for a key it needs.
  assertEquals(connectionToolkitForNeed("a connected GitHub account"), "github");
  assertEquals(connectionToolkitForNeed("a connected Gmail account, GMAIL_CLIENT_SECRET"), null);
  assertEquals(connectionToolkitForNeed("a connected Supabase account and SUPABASE_SERVICE_KEY"), null);
  assertEquals(connectionToolkitForNeed("TAVILY_API_KEY to search"), null);
});

Deno.test("a connected account leaves no row asking for one", () => {
  // Every toolkit the registry actually asks about, so the test cannot pass by connecting a set the
  // tree has already outgrown.
  const connections = Object.fromEntries(requiredConnectionToolkits().map((toolkit) => [toolkit, "connected" as const]));
  const view = buildCatalogView({
    productMode: "free",
    secretNames: [],
    hasVisionModel: true,
    connections,
    vaultEntries: [],
  });
  const asking = view.families.flatMap((family) => family.skills).filter((skill) => !skill.available && skill.connectToolkit !== null);
  assertEquals(asking.length, 0, `connected rows must not ask for a connection: ${asking.map((skill) => skill.id).join(",")}`);
});
