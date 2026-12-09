// A skill that runs on the person's own connected account must be greyed out only when that account
// really is missing, and must say which of the two it is: no connection, or a check that failed.
// Before this file the catalog answered that question by rule and never looked, so GitHub, calendar
// and Drive read 0 out of 43 with nothing to connect them to the truth.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildCatalogView, requiredConnectionToolkits, type CatalogSkill, type CatalogView } from "./catalog.ts";

const NOTHING_CONFIGURED = { secretNames: [] as string[], hasVisionModel: true };

function rows(view: CatalogView): CatalogSkill[] {
  return view.families.flatMap((family) => family.skills);
}

function row(view: CatalogView, id: string): CatalogSkill {
  const found = rows(view).find((skill) => skill.id === id);
  if (!found) throw new Error(`catalog is missing ${id}`);
  return found;
}

function family(view: CatalogView, key: string) {
  const found = view.families.find((entry) => entry.key === key);
  if (!found) throw new Error(`catalog is missing the ${key} family`);
  return found;
}

/**
 * Every row whose availability is decided by a connected-account check.
 *
 * The outgoing `needs` are the person's words now, so they no longer carry the raw
 * "connected ... account" requirement. The three toolkits this test connects are the signal instead.
 */
const CONNECTION_ROWS = rows(buildCatalogView(NOTHING_CONFIGURED)).filter((skill) => skill.connectionGated);

Deno.test("a connected account turns its family on", () => {
  const view = buildCatalogView({ ...NOTHING_CONFIGURED, connections: { github: "connected" } });
  const search = row(view, "github.search_repos");
  assertEquals(search.available, true);
  assertEquals(search.reasonAr, null);
  assertEquals(family(view, "github").available, family(view, "github").total);
});

Deno.test("no connection keeps the row off and tells him to connect the account", () => {
  const view = buildCatalogView({ ...NOTHING_CONFIGURED, connections: { github: "none" } });
  const search = row(view, "github.search_repos");
  assertEquals(search.available, false);
  assertEquals(search.reasonAr?.includes("حساب مربوط"), true);
});

Deno.test("a check that failed says it could not tell, not that he never connected", () => {
  const view = buildCatalogView({ ...NOTHING_CONFIGURED, connections: { github: "unknown" } });
  const search = row(view, "github.search_repos");
  assertEquals(search.available, false);
  assertEquals(search.reasonAr?.includes("تعذر التحقق"), true);
  assertEquals(search.reasonAr?.includes("قبل ما تشتغل"), false);
});

Deno.test("connecting every toolkit that gates a row moves every row that was waiting for one", () => {
  const before = buildCatalogView(NOTHING_CONFIGURED);
  const toolkits = requiredConnectionToolkits();
  assertEquals(toolkits.length > 0, true, "no toolkit gates a row, so this test proves nothing");
  const connected = Object.fromEntries(toolkits.map((toolkit) => [toolkit, "connected" as const]));
  const after = buildCatalogView({ ...NOTHING_CONFIGURED, connections: connected });
  assertEquals(after.counts.available, before.counts.available + CONNECTION_ROWS.length);
  for (const skill of CONNECTION_ROWS) {
    assertEquals(row(after, skill.id).available, true, `${skill.id} is still off with its account connected`);
  }
  // One toolkit's answer never leaks into another family.
  const onlyGithub = buildCatalogView({ ...NOTHING_CONFIGURED, connections: { github: "connected" } });
  assertEquals(family(onlyGithub, "calendar").available, 0);
  assertEquals(family(onlyGithub, "drive").available, 0);
});

Deno.test("a catalog built without any probe result behaves exactly as it did before", () => {
  const view = buildCatalogView(NOTHING_CONFIGURED);
  for (const skill of CONNECTION_ROWS) {
    assertEquals(row(view, skill.id).available, false, `${skill.id} is offered with no connection check`);
    assertEquals(row(view, skill.id).reasonAr?.includes("حساب مربوط"), true);
  }
});
