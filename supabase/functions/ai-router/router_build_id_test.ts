// The build id: the running function can say which source it is.
//
// The question this answers is the one that cost a day: "is what is serving the same bytes as what
// shipped before". A deploy log says what was uploaded, a platform read says what is stored, and
// neither is the code that answers a request. This constant is injected at build time from a digest
// of the source, so the function itself can be asked.
import { assert, assertEquals } from "jsr:@std/assert";

const ROUTER = new URL("./index.ts", import.meta.url);
const SCRIPT = new URL("../../../scripts/router-build-id.mjs", import.meta.url);

async function run(args: string[]): Promise<string> {
  const proc = new Deno.Command("node", { args: [SCRIPT.pathname, ...args], stdout: "piped", stderr: "piped" });
  const { code, stdout, stderr } = await proc.output();
  if (code !== 0) throw new Error(`router-build-id failed: ${new TextDecoder().decode(stderr)}`);
  return new TextDecoder().decode(stdout).trim();
}

Deno.test("the probe answers with the build id, and the id is a source digest", async () => {
  const source = await Deno.readTextFile(ROUTER);
  // The route exists, behind the same authentication and admission as every other call.
  assert(source.includes('body.probe === "build"'), "the build probe route is gone");
  assert(source.includes("ROUTER_BUILD_ID"), "the build id is not read anywhere");
  // It is answered before any model work, and it writes nothing: the only thing in the block is the
  // response, so a probe cannot be charged as a turn.
  const at = source.indexOf('body.probe === "build"');
  const block = source.slice(at, at + 260);
  assert(block.includes("build_id: ROUTER_BUILD_ID"), "the probe does not return the build id");
  assertEquals(/supabase|insert|record/i.test(block), false, "the probe does something besides answering");

  const first = await run([]);
  const second = await run([]);
  assertEquals(first, second, "the digest is not deterministic");
  assertEquals(/^[0-9a-f]{64}$/.test(first), true, `the digest is not a sha256: ${first}`);
});

Deno.test("the digest covers the bundle's sources and no test file", async () => {
  const paths = (await run(["--paths"])).split("\n").filter(Boolean);
  assert(paths.length > 100, `the digest covers only ${paths.length} files`);
  assert(paths.every((path) => path.startsWith("supabase/functions/ai-router/") || path.startsWith("supabase/functions/_shared/")), "a file outside the router and shared tree is in the digest");
  assertEquals(paths.some((path) => path.endsWith("_test.ts")), false, "a test file is in the digest, so a test edit would change what the function claims to be");
  assert(paths.includes("supabase/functions/ai-router/index.ts"), "the router entry is not in the digest");
});

Deno.test("an unset build id is a failure, never a placeholder", async () => {
  const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(!source.includes('"unbuilt"'), "a placeholder build id came back: a probe that answers nothing looks like a proof");
  assert(source.includes('code: "build_id_unavailable"'), "the probe does not refuse when the id is missing");
  assert(/ROUTER_BUILD_ID\b[^;]*Deno\.env\.get\("ROUTER_BUILD_ID"\)/s.test(source), "the deploy-time secret is not read");
});
