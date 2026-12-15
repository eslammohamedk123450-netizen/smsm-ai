// supabase/functions/ai-router/agent/workspace_lifecycle_test.ts
//
// The arithmetic and the vocabulary of closing a dead row. The router itself cannot run in a test,
// so the wiring is checked by reading the path in loop_wiring_test.ts; what is decided here is
// checked here.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  NON_TERMINAL_WORKSPACE_STATUSES,
  STALE_WORKSPACE_MINUTES,
  staleWorkspaceCutoff,
  strandedFinalResult,
  supersededFinalResult,
} from "./workspace_lifecycle.ts";

Deno.test("a row untouched for the stale window cannot still be working", () => {
  const now = Date.parse("2026-12-10T02:30:00.000Z");
  assertEquals(staleWorkspaceCutoff(now), "2026-12-10T02:00:00.000Z");
  assertEquals(STALE_WORKSPACE_MINUTES, 30);
  // The window is a parameter, so a shorter one can be tested without changing the default.
  assertEquals(staleWorkspaceCutoff(now, 5), "2026-12-10T02:25:00.000Z");
});

Deno.test("the statuses a dying turn can leave behind are the non-terminal ones", () => {
  assertEquals([...NON_TERMINAL_WORKSPACE_STATUSES], ["planning", "executing", "reviewing", "retrying"]);
  // A terminal status in this list would let the sweep overwrite a finished row.
  for (const terminal of ["completed", "failed", "cancelled"]) {
    assertEquals(NON_TERMINAL_WORKSPACE_STATUSES.includes(terminal as never), false);
  }
});

Deno.test("a superseded row names the request that replaced it", () => {
  assertEquals(supersededFinalResult("b44099b4"), { reason: "superseded", superseded_by: "b44099b4" });
});

Deno.test("a row closed by a dying invocation says whether the person left or the turn broke", () => {
  assertEquals(strandedFinalResult(true, "aborted").reason, "client_cancelled");
  assertEquals(strandedFinalResult(false, "boom").reason, "unhandled_router_error");
  assertEquals(String(strandedFinalResult(false, "x".repeat(600)).detail).length, 300);
});
