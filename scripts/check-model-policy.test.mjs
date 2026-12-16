// The check has a rule and a header, and on 16 Dec they disagreed: the header said a test may name a
// model the product does not call, but only the slug rule was exempted, so a fixture quoting a
// provider's error body turned the build red and ten deploys failed. These tests hold the agreement
// in place, so the next person does not have to rediscover it by reading the script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "check-model-policy.mjs");

/** A throwaway tree with the script and the baseline, so a fixture can be whatever the case needs. */
function tree(files, baseline = "") {
  const root = mkdtempSync(join(tmpdir(), "model-policy-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "supabase", "functions"), { recursive: true });
  copyFileSync(SCRIPT, join(root, "scripts", "check-model-policy.mjs"));
  writeFileSync(join(root, "scripts", "model-policy-baseline.txt"), baseline);
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  const run = spawnSync(process.execPath, ["scripts/check-model-policy.mjs"], { cwd: root, encoding: "utf8" });
  return { code: run.status, out: run.stdout + run.stderr };
}

test("a comment naming a model is not a model choice", () => {
  const { code, out } = tree({
    "supabase/functions/a.ts": '// The live turn: gpt-6-luna answered 503 after 6,599ms.\nexport const x = 1;\n',
  });
  assert.equal(code, 0, out);
});

test("a test fixture may name a model the product does not call", () => {
  const { code, out } = tree({
    "supabase/functions/a_test.ts": 'export const fixture = "gemini-2.0-flash";\n',
  });
  assert.equal(code, 0, out);
});

test("source that names a model fails, and the error says which", () => {
  const { code, out } = tree({
    "supabase/functions/a.ts": 'export const model = "gpt-6-luna";\n',
  });
  assert.equal(code, 1, out);
  assert.match(out, /gpt-6-luna/, out);
});

test("a model slug from an unlisted provider fails, and the error names it", () => {
  const { code, out } = tree({
    "supabase/functions/a.ts": 'export const model = "minimax-2";\n',
  });
  assert.equal(code, 1, out);
  assert.match(out, /minimax-2/, "the error must name what it caught: " + out);
});

test("a baseline line for a clean file fails as stale", () => {
  const { code, out } = tree(
    { "supabase/functions/a.ts": "export const x = 1;\n" },
    "supabase/functions/a.ts  # nothing here any more\n",
  );
  assert.equal(code, 1, out);
  assert.match(out, /stale/, out);
});

test("a test fixture may hold a model order the product does not call", () => {
  const { code, out } = tree({
    "supabase/functions/a_test.ts": 'export const LANE_MODELS = ["gpt-6-luna", "deepseek-v4"];\n',
  });
  assert.equal(code, 0, out);
});

test("source that holds a model order fails", () => {
  const { code, out } = tree({
    "supabase/functions/a.ts": 'export const LANE_MODELS = ["gpt-6-luna"];\n',
  });
  assert.equal(code, 1, out);
});
