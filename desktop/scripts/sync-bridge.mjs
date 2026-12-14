// Copy the bridge next to the app before packaging.
//
// The bridge is one program with two homes: the shell installers put it in ~/.solina/app, and
// this app carries its own copy in resources/bridge so a person who installed the desktop app
// never needs Node, a terminal, or the installers. Same files, same relay, same policy.
//
// Kept as a script rather than a copy in git so there is exactly one source of truth: ../bridge.

import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "..", "..", "bridge");
const target = join(here, "..", "bridge");

const wanted = ["solina-bridge.mjs", "lib/exec.mjs", "policy.json"];

await rm(target, { recursive: true, force: true });
for (const file of wanted) {
  const from = join(source, file);
  const to = join(target, file);
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to);
}

// A build that copied a bridge it cannot run is worse than a build that stopped.
const bridge = await readFile(join(target, "solina-bridge.mjs"), "utf8");
if (!bridge.includes("createRelay") && !bridge.includes("/v1/pair/start")) {
  throw new Error("bridge/solina-bridge.mjs does not look like the bridge");
}
console.log(`bridge copied: ${wanted.join(", ")}`);
