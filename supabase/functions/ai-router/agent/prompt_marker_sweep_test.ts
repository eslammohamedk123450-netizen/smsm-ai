// No prompt in this function spells the unusable-source marker.
//
// Measured 19 Dec, the Wikipedia turn: the planner prompt carried «a marker such as NO USABLE SOURCE»,
// the conversation held one user message and no tool row, and the reply said the tool returned that
// marker. A rule written to stop a fabricated answer supplied the words for one.
//
// The planner's own prompt is pinned by planner_prompt_marker_test.ts, through its builder. This is
// the sweep for the rest: the step note the writer is handed is assembled inside index.ts, where no
// builder exists to call, so the check is made on the source text - a rule may describe the shape of
// an unusable result, and only the result itself may spell it. The files that must keep the words are
// named here: evidence_digest.ts writes the marker into the digest, and served_answer.ts strips it
// from served text. Both are about the result, not about a rule.

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROOT = new URL("../", import.meta.url);

/** Files whose job is the marker itself: the digest that writes it, and the served text that loses it. */
const MAY_SPELL_IT: ReadonlySet<string> = new Set([
  "agent/evidence_digest.ts",
]);

const isComment = (line: string): boolean => {
  const trimmed = line.trim();
  return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*");
};

async function sourceFiles(dir: URL, out: string[] = []): Promise<string[]> {
  for await (const entry of Deno.readDir(dir)) {
    const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
    if (entry.isDirectory) {
      await sourceFiles(child, out);
      continue;
    }
    if (!entry.name.endsWith(".ts")) continue;
    // A test file may name the marker to pin its absence; it is not handed to a model.
    if (entry.name.endsWith("_test.ts") || entry.name.endsWith(".test.ts")) continue;
    out.push(child.pathname);
  }
  return out;
}

Deno.test("no prompt line in ai-router spells the unusable-source marker", async () => {
  const root = new URL("file://" + ROOT.pathname);
  const offenders: string[] = [];
  for (const path of await sourceFiles(root)) {
    const relative = path.slice(root.pathname.length);
    if (MAY_SPELL_IT.has(relative)) continue;
    const text = await Deno.readTextFile(path);
    text.split("\n").forEach((line, index) => {
      if (isComment(line)) return;
      // Case matters: the marker is the uppercase token the model hands back. A note that says a
      // search "found no usable source" in its own words is the shape, and the shape is allowed.
      if (/NO\s+USABLE\s+SOURCE/u.test(line)) offenders.push(`${relative}:${index + 1}`);
    });
  }
  assertEquals(offenders, []);
});

Deno.test("the rule that replaced it is still in the writer's step note", async () => {
  const text = await Deno.readTextFile(new URL("index.ts", ROOT));
  assertStringIncludes(text, "If the digest came back empty, or marked as not usable");
  assertStringIncludes(text, "Never answer a live-fact question from memory in that case");
});
