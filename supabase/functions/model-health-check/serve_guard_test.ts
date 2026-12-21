import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec: Deno.serve ran on import, so any test that imported this file bound port 8000.
// The reviewer hit it and worked around it with -A, and the gate runs -A - so the defect was hidden behind
// the gate rather than caught by it. The guard is the same one ai-router uses.

Deno.test("the health check serves only when it is the entrypoint", async () => {
  const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assertEquals(source.includes("if (import.meta.main)"), true, "Deno.serve runs on import");
  const at = source.indexOf("if (import.meta.main)");
  const serve = source.indexOf("Deno.serve(");
  assertEquals(serve > at, true, "Deno.serve is outside the guard");
});

Deno.test("importing the file does not start a server", async () => {
  // The import is the test: before the guard this bound port 8000 and the suite failed without -A.
  await import("./index.ts");
});
