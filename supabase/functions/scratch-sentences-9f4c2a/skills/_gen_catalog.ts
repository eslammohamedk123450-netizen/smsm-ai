// Writes CATALOG.md from the registry, so the table cannot drift from the code:
//   deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts
import { BLOCKED, CATALOG_ONLY, SKILLS, skillCatalog } from "./registry.ts";

const rows = skillCatalog();
const lines = [
  "# Skill catalog",
  "",
  "Every skill that came out of the Studio source, with where it came from and whether the agent can",
  "call it today. Generated from `registry.ts` (`skillCatalog()`), so this table cannot drift from the",
  "code: re-run `deno run --allow-read --allow-write --allow-env --node-modules-dir=auto _gen_catalog.ts`.",
  "",
  `Registered (test passed): **${SKILLS.length}**. Blocked by the gate: **${BLOCKED.length}**. Catalogued but not wired: **${CATALOG_ONLY.length}**.`,
  "",
  "| # | skill | family | runner | status | state | Studio source | needs |",
  "|---|-------|--------|--------|--------|-------|----------------|-------|",
];
rows.forEach((r, i) => {
  const needs = (r.needs as string[]).length ? (r.needs as string[]).join("; ") : "—";
  lines.push(`| ${i + 1} | \`${r.id}\` | ${r.family} | ${r.runner} | ${r.status} | ${r.state} | \`${r.source}\` | ${needs} |`);
});
lines.push("");
Deno.writeTextFileSync(new URL("./CATALOG.md", import.meta.url), lines.join("\n"));
console.log(`wrote ${rows.length} rows`);
