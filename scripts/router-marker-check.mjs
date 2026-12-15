// Every marker the branch must carry is present in the bundle that is about to ship.
//
// A publish can add what it meant to add and still remove something nobody looked for: that is what
// happened on 15 Dec, when a publish went out from an older lineage and three capabilities that were
// already live went with it. The build id catches the lineage; this catches the contents.
//
// Usage: node scripts/router-marker-check.mjs [--bundle path] [--manifest path] [--json]
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const bundlePath = option('--bundle', 'supabase/deploy-artifacts/ai-router.bundle.js');
const manifestPath = option('--manifest', 'supabase/functions/ai-router/markers.json');
const asJson = args.includes('--json');

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const bundle = readFileSync(bundlePath, 'utf8');

const results = manifest.markers.map((marker) => {
  const hits = bundle.split(marker.string).length - 1;
  return { id: marker.id, string: marker.string, since: marker.since, hits, present: hits > 0 };
});
const missing = results.filter((result) => !result.present);

if (asJson) {
  process.stdout.write(JSON.stringify({ bundlePath, manifestPath, checked: results.length, missing: missing.length, results }, null, 2) + '\n');
} else {
  for (const result of results) {
    process.stdout.write(`${result.present ? 'present' : 'MISSING'}  ${result.id.padEnd(16)} ${result.string}${result.present ? ` (${result.hits})` : `  since ${result.since}`}\n`);
  }
  process.stdout.write(`\n${results.length - missing.length} of ${results.length} markers present in ${bundlePath}\n`);
}
if (missing.length > 0) {
  if (!asJson) process.stderr.write(`\n::error title=Missing markers::${missing.map((m) => m.string).join(', ')} are in the manifest and not in the bundle.\n`);
  process.exit(1);
}
