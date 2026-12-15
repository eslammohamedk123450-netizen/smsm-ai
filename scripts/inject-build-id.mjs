// Put the router's build id into the deploy tree, from the tree being deployed.
//
// The probe in ai-router answers with this number, or refuses. The number has to come from the source
// that is being shipped, and a second person has to be able to arrive at it independently - so it is
// computed here by scripts/router-build-id.mjs over the checkout, before anything is injected, and a
// clean checkout of the same commit produces the same number.
//
// The injection is one generated line, added to the staged copy only. The repository keeps the line
// out, so the digest of the repository is the digest the function answers: if the line were committed,
// the digest would cover itself and could never be recomputed by anyone.
//
//   node scripts/inject-build-id.mjs <staged-functions-dir>
//
// Exits non-zero rather than writing an empty or placeholder id: a probe that answers a placeholder is
// worse than a probe that is not there.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const staged = process.argv[2];
if (!staged) {
  console.error('usage: node scripts/inject-build-id.mjs <staged-functions-dir>');
  process.exit(2);
}

const id = execFileSync('node', ['scripts/router-build-id.mjs'], { encoding: 'utf8' }).trim();
if (!/^[0-9a-f]{64}$/.test(id)) {
  console.error(`inject-build-id: the generator did not produce a sha256 (got ${JSON.stringify(id)})`);
  process.exit(1);
}

const target = join(staged, 'ai-router', 'index.ts');
const source = readFileSync(target, 'utf8');
const marker = 'Deno.env.set("ROUTER_BUILD_ID"';
if (source.includes(marker)) {
  console.error('inject-build-id: the staged entry already carries a build id');
  process.exit(1);
}
const line = `// Generated at deploy by scripts/inject-build-id.mjs from the tree being deployed.\nDeno.env.set("ROUTER_BUILD_ID", ${JSON.stringify(id)});\n`;
writeFileSync(target, line + source);
process.stdout.write(`${id}\n`);
