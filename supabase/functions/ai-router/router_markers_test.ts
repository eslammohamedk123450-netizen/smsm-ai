// The marker manifest: what a publish from this branch must carry.
//
// Two lists in one file - the newest markers, and every marker that was already live - so a publish
// that adds what it meant to add and silently drops something else fails here. The v381 publish was
// that failure: an older lineage went out carrying its own change and without four capabilities that
// were already serving.
import { assert, assertEquals } from "jsr:@std/assert";

const MANIFEST = new URL("./markers.json", import.meta.url);
const ROOTS = [new URL("./", import.meta.url), new URL("../_shared/", import.meta.url)];

interface Marker { id: string; string: string; since: string; note: string }

async function sources(): Promise<string[]> {
  const out: string[] = [];
  for (const root of ROOTS) {
    for await (const entry of walk(root)) {
      if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) out.push(await Deno.readTextFile(entry.url));
    }
  }
  return out;
}

async function* walk(dir: URL): AsyncGenerator<{ name: string; url: URL }> {
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
    if (entry.isDirectory) yield* walk(url);
    else yield { name: entry.name, url };
  }
}

const manifest = JSON.parse(await Deno.readTextFile(MANIFEST)) as { version: number; markers: Marker[] };

Deno.test("the manifest is well formed, and no marker is listed twice", () => {
  assertEquals(manifest.version, 1);
  assert(manifest.markers.length >= 5, `only ${manifest.markers.length} markers are listed`);
  const ids = new Set<string>();
  const strings = new Set<string>();
  for (const marker of manifest.markers) {
    assert(marker.id && !ids.has(marker.id), `duplicate marker id: ${marker.id}`);
    ids.add(marker.id);
    assert(marker.string && !strings.has(marker.string), `duplicate marker string: ${marker.string}`);
    strings.add(marker.string);
    assert(/^[0-9a-f]{7,40}$/.test(marker.since), `${marker.id} has no commit it came from: ${marker.since}`);
    assert(marker.note.length > 10, `${marker.id} does not say what it is`);
  }
});

Deno.test("every marker in the manifest is in the source this branch builds", async () => {
  const text = (await sources()).join("\n");
  const missing = manifest.markers.filter((marker) => !text.includes(marker.string));
  assertEquals(missing.map((marker) => marker.string), [], "a marker is in the manifest and not in the source");
});
