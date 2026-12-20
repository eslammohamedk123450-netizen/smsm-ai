// Importing the router must not start a server, and the handler must be reachable.
//
// Measured 20 Dec: the only way to measure a change was publish, run thirteen live turns, roll back -
// one publish and about ten minutes per experiment. A test needs the handler; a module that opens a
// listener on import cannot be imported by a test at all.
//
// The spy is what makes this a test and not a hope: Deno.serve is replaced before the dynamic import,
// so a module that still serves at module scope is counted. Measured both ways - with the guard the
// count is 0, with the guard removed it is 1.

import { assertEquals } from "jsr:@std/assert@1";

Deno.test("importing the router exposes handleRequest and opens no listener", async () => {
  let served = 0;
  const realServe = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (..._args: unknown[]) => {
    served += 1;
    return { finished: Promise.resolve(), shutdown: async () => {}, ref: () => {}, unref: () => {} };
  };
  let router: Record<string, unknown>;
  try {
    router = await import("./index.ts") as Record<string, unknown>;
  } finally {
    // deno-lint-ignore no-explicit-any
    (Deno as any).serve = realServe;
  }
  assertEquals(served, 0, "the module served at import time: the listener is not behind import.meta.main");
  assertEquals(typeof router.handleRequest, "function", "handleRequest is not exported");
});
