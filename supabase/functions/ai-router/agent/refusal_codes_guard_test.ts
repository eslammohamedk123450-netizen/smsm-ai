// Every refusal code a skill can return is classified by the loop, or this fails.
//
// The loop decides what a refused step means by reading its `refused` code: a permission refusal is
// answered with the family's own sentence, a channel refusal says nothing ran, a clarify refusal
// asks. A code in none of those sets classifies as null and the turn falls through to the ordinary
// path, where it ends as a generic failure with a generic answer - the refusal's own words are lost
// and nobody sees that the skill had something specific to say.
//
// That is the same shape as the failure-reason drift this branch already guards: a union grows and a
// reader keeps its old list. The failure-reason guard reads the loop's own union; this one reads the
// refusal codes out of the source, so a new code cannot ship unclassified and unnoticed.

import { classifyRefusal } from "./staged_loop.ts";

const HERE = new URL(".", import.meta.url).pathname;

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory) {
      if (entry.name === "node_modules") continue;
      out.push(...await sourceFiles(`${path}/`));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) {
      out.push(path);
    }
  }
  return out;
}

const CODE = /refused:\s*["']([a-zA-Z0-9_]+)["']/g;

Deno.test("every refusal code in the source is classified by the loop", async () => {
  const unclassified: string[] = [];
  let seen = 0;
  for (const file of await sourceFiles(HERE)) {
    const text = await Deno.readTextFile(file);
    for (const match of text.matchAll(CODE)) {
      seen += 1;
      const code = match[1];
      if (classifyRefusal(code) === null) unclassified.push(`${code} in ${file.replace(HERE, "")}`);
    }
  }
  if (seen === 0) throw new Error("the guard found no refusal codes at all, so it is not reading the source");
  if (unclassified.length) {
    throw new Error(`refusal codes the loop cannot classify: ${[...new Set(unclassified)].join(", ")}`);
  }
});
