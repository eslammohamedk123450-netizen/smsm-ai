#!/usr/bin/env node
// The lane table is the only place a model is decided. This checks the tree that ships.
//
// His policy, 15 Dec: chat is luna and only luna, everything behind the chat is the free allowance,
// and the lane table decides which model answers. The document runner pinned a provider id, that key
// hit its spending limit, and the whole product stopped summarising; the memory judgement was pinned
// the same way. A model id written in code cannot move to the next row when the first one runs out of
// credit, so no file under supabase/functions may name one.
//
// This used to be a rule a reviewer held in his head and re-ran by eye, which is the same failure
// shape as a status list written twice. It is a step in the build now, so a tree that names a provider
// id goes red on the commit that adds it rather than at the next review.
//
// The baseline is the debt that already existed when the check was written. It only shrinks: a file
// listed there that is now clean fails the check until its line is deleted, so the list cannot rot
// into a permanent allowlist.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = "supabase/functions";
const BASELINE = "scripts/model-policy-baseline.txt";

// Provider model ids. A model identifier is a name a provider chose; it belongs in the lane table.
const MODEL_ID =
  /\b(?:gpt-[0-9][0-9a-z.-]*|o[13](?:-[a-z0-9]+)+|claude-[0-9][0-9a-z.-]*|gemini-[0-9][0-9a-z.-]*|llama-[0-9][0-9a-z.-]*|mistral-[0-9][0-9a-z.-]*|qwen[0-9][0-9a-z.-]*|deepseek-[a-z0-9][0-9a-z.:-]*|grok-[0-9][0-9a-z.-]*|agnes-[0-9][0-9a-z.-]*|text-embedding-[0-9][0-9a-z-]*)/g;
// The same defect with a provider nobody listed. A model identifier is `name-<major>[.<minor>][-tag]`
// and the list above only knows the providers we had seen by the day it was written, so the next
// provider's slug would have shipped unseen. This is the shape, not a list: it is checked only in
// source, only on a line that is choosing a model, and never in a test file, because a fixture is
// allowed to name a model the product does not call. Measured before it was added: shape alone in
// source matched 255 tokens, almost all uuid fragments and fixture labels; gated on the line naming a
// model, route, lane or provider and excluding tests, it matched three real files.
const MODEL_SLUG_SHAPE = /\b[a-z][a-z0-9]*(?:[.-][0-9][0-9a-z.:-]*)+/g;
const MODEL_CONTEXT = /\b(model|modelId|model_id|model_name|model_identifier|route|lane|provider)\b/i;

// A model order or model set written as a constant: the second way the same policy gets restated.
const MODEL_LIST = /\b(?:APPROVED_MODEL_CHAIN|MODEL_CHAIN|[A-Z_]*MODELS?|MODEL_ORDER|MODEL_PREFERENCE)\s*(?::[^=]+)?=\s*[[{]/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === "node_modules" || entry === ".git") continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, out);
    else if (/\.(ts|mjs|js)$/.test(entry)) out.push(path);
  }
  return out;
}

/**
 * A comment cannot choose a model. The scan used to read the whole file text, so a comment that
 * quoted the incident - "gpt-6-luna answered 503 after 6,599ms" - turned the build red on 16 Dec and
 * blocked ten runs. Strip comments before the id scan; keep `https://` intact by requiring the two
 * slashes not to follow a colon.
 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** A test file may name a model the product does not call; source may not. */
function isTestFile(path) {
  return /(_test\.(tsx?|mjs|js)|\.test\.(tsx?|mjs|js))$/.test(path) || /\/(tests?)\//.test(path);
}

function violationsIn(path) {
  const text = readFileSync(path, "utf8");
  const code = stripComments(text);
  const source = !isTestFile(path);
  const ids = new Set();
  // Same exemption the slug rule already has: a fixture is allowed to name a model the product
  // does not call. Applying it to one rule and not the other is what made the two disagree.
  if (source) for (const match of code.matchAll(MODEL_ID)) ids.add(match[0]);
  const lists = [];
  const slugs = new Set();
  text.split("\n").forEach((line, index) => {
    // The same reason the id rule exempts tests: a fixture may hold a model order the product does
    // not call, and a baseline line written to get past a rule that should not apply is how a rule
    // stops meaning anything.
    if (source && MODEL_LIST.test(line) && !/^\s*(\/\/|\*)/.test(line)) lists.push(index + 1);
    if (!source || /^\s*(\/\/|\*)/.test(line) || !MODEL_CONTEXT.test(line)) return;
    for (const literal of line.matchAll(/"([^"\n]{2,60})"|'([^'\n]{2,60})'/g)) {
      const value = literal[1] ?? literal[2] ?? "";
      for (const slug of value.matchAll(MODEL_SLUG_SHAPE)) slugs.add(slug[0]);
    }
  });
  return { ids: [...ids].sort(), lists, slugs: [...slugs].sort() };
}

function readBaseline() {
  const map = new Map();
  let text = "";
  try {
    text = readFileSync(BASELINE, "utf8");
  } catch {
    return map;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [path, ...rest] = line.split("#");
    map.set(path.trim(), rest.join("#").trim());
  }
  return map;
}

const baseline = readBaseline();
const found = new Map();
for (const path of walk(ROOT)) {
  const rel = relative(".", path);
  const { ids, lists, slugs } = violationsIn(path);
  if (ids.length || lists.length || slugs.length) found.set(rel, { ids, lists, slugs });
}

const known = [...found.keys()].filter((path) => baseline.has(path));
const fresh = [...found.keys()].filter((path) => !baseline.has(path));
const stale = [...baseline.keys()].filter((path) => !found.has(path));

console.log(`model policy: ${found.size} file(s) under ${ROOT} name a provider id, ${known.length} of them in the baseline`);

let failed = false;
for (const path of fresh.sort()) {
  const { ids, lists, slugs } = found.get(path);
  failed = true;
  console.error(`::error file=${path}::names a model in code: ${[...ids, ...slugs, ...lists.map((n) => `model list at line ${n}`)].join(", ")}`);
  console.error(`  ${path}: ${[...ids, ...slugs].join(", ")}${lists.length ? ` (model list, line ${lists.join(", ")})` : ""}`);
  console.error("  A model belongs in suly_model_lanes, read through _shared/model_lanes.ts. If this file must name one, add a baseline line with the reason.");
}
for (const path of stale.sort()) {
  failed = true;
  console.error(`::error file=${path}::baseline line is stale: this file no longer names a model, delete its line from ${BASELINE}`);
}

if (failed) {
  console.error("model policy: FAILED");
  process.exit(1);
}
console.log("model policy: clean (no new provider ids, no stale baseline lines)");
