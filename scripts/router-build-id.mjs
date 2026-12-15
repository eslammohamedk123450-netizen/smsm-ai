// The router's build id: a digest of the source that goes into the bundle.
//
// Why not a hash of the bundle itself: injecting the bundle's own hash into the bundle changes the
// bundle, so the value served would never be the hash of the bytes that served it. A digest of the
// inputs has no such circle, and anyone can recompute it from the tree: build the same tree, get the
// same id, and the function that answers says which tree it is.
//
// It covers exactly the files the bundler reads: the router and the shared tree it imports from.
// Tests are excluded, because they never reach the bundle, and a test edit must not change what the
// running function claims to be.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOTS = ['supabase/functions/ai-router', 'supabase/functions/_shared'];

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, out);
    else if (name.endsWith('.ts') && !name.endsWith('_test.ts')) out.push(path);
  }
  return out;
}

const files = ROOTS.flatMap((root) => walk(root)).sort();
const hash = createHash('sha256');
for (const file of files) {
  hash.update(relative('.', file));
  hash.update('\0');
  hash.update(readFileSync(file));
  hash.update('\0');
}
const id = hash.digest('hex');
if (process.argv.includes('--paths')) {
  process.stdout.write(`${files.map((file) => relative('.', file)).join('\n')}\n`);
} else {
  process.stdout.write(id);
}
