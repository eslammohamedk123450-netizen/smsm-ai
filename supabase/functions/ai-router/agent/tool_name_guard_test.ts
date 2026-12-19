// A tool name written by hand in this function has to be a name the surface actually has.
//
// Measured 19 Dec, and it cost a publish: the schema fallback looked for `web_search` and
// `document_read` - the names in `agent/tools.ts`, an OpenAI-shaped catalog nothing builds the
// planner's surface from - while the surface names the same tool `web.search` (agent/tool_registry.ts)
// and carries its schema there. The fallback returned nothing on every turn that needed it, and the
// test was green because the test used the same wrong names.
//
// Three times that day the measurement was taken on something that was not the thing that runs:
// release/v1 instead of the live line, the gate on a dirty worktree, and this. A hand-written name is
// the same mistake in its smallest form, so it is checked here instead of being found by a person.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { FALLBACK_SCHEMA_TOOLS, FALLBACK_SCHEMAS } from "./planner_prompt.ts";
import { getAgentToolRegistry } from "./tool_registry.ts";

const registryNames = new Set(getAgentToolRegistry().map((tool) => tool.name));

/** Every skill id the executor can run: the ids the family files define. */
async function skillIds(): Promise<Set<string>> {
  const names = new Set<string>();
  const dir = new URL("../skills/families/", import.meta.url);
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.name.endsWith(".ts")) continue;
    const text = await Deno.readTextFile(new URL(entry.name, dir));
    for (const match of text.matchAll(/\bid:\s*"([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)"/gu)) names.add(match[1]);
  }
  return names;
}

const skillNames = await skillIds();
const known = (name: string): boolean => registryNames.has(name) || skillNames.has(name);

Deno.test("every fallback tool is a name the surface has", () => {
  for (const name of FALLBACK_SCHEMA_TOOLS) {
    assert(known(name), `the fallback names ${name}, which is not on the surface (registry) or in the skills index`);
  }
});

Deno.test("every fallback tool carries a schema, or the fallback is useless for it", () => {
  for (const name of FALLBACK_SCHEMA_TOOLS) {
    if (!registryNames.has(name)) continue; // a skill carries its own schema
    const schema = FALLBACK_SCHEMAS[name];
    assert(schema && Object.keys(schema).length > 0, `the fallback has no schema for ${name}`);
  }
  assertEquals(Object.keys(FALLBACK_SCHEMAS).length > 0, true, "no fallback schema resolved at all");
});

Deno.test("no file in this function compares a tool against a name the surface does not have", async () => {
  // Exact-equality comparisons only: `tool === "x"` and `toolName === "x"`. A family prefix
  // ("reading.", "gmail.") is a different thing and is not checked here.
  const files: string[] = [];
  const walk = async (dir: URL): Promise<void> => {
    for await (const entry of Deno.readDir(dir)) {
      const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
      if (entry.isDirectory) {
        await walk(child);
        continue;
      }
      if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts") && !entry.name.endsWith(".test.ts")) {
        files.push(child.pathname);
      }
    }
  };
  const root = new URL("../", import.meta.url);
  await walk(root);
  const offenders: string[] = [];
  const pattern = /\b(?:tool|toolName|name|slug)\s*===\s*"([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)"/gu;
  for (const path of files) {
    const text = await Deno.readTextFile(path);
    for (const match of text.matchAll(pattern)) {
      const name = match[1];
      if (known(name)) continue;
      offenders.push(`${path.slice(root.pathname.length)}: ${name}`);
    }
  }
  assertEquals(offenders, []);
});
