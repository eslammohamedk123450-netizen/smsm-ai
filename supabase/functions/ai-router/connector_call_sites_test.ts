// supabase/functions/ai-router/connector_call_sites_test.ts
//
// The connector decisions, and the function each one is decided by.
//
// On 18 Dec a plant made the conversation detector return null and agent/execution_mode_cases_test.ts
// stayed 5/5 green: it computed the connector flag with `detectComposioToolkitRequest` (one message)
// while the router computes it with `detectComposioToolkitRequestFromConversation`. The test nearest
// the decision could not see the decision die. That is a class, not an incident - a test that calls a
// sibling of the function the router calls is green about nothing - so this file holds the class
// rather than the incident. Every connector decision is listed with the call the router makes, and no
// connector test may compute one of them with a function the router does not call.
//
// Read as text, and that is the honest form here: the claim is which function a call site names, and
// no runtime observation can see a call that is not made. Three limits, stated rather than hidden:
//
//   * comments are stripped before the scan, because a commented-out call cannot run;
//   * a file that builds an input for a decision may use the superseded function, and is named below
//     with its reason, so the allowance is visible instead of implied;
//   * this is an inventory of call sites, not a behaviour test. Two of the decisions below are pinned
//     as text and only as text (`approval_continuation_wiring_test.ts`, `read_guard_wiring_test.ts`);
//     their behaviour lives in `_shared/connector_approval_test.ts`, `_shared/approval_continuation
//     .test.ts` and `read_landed_test.ts`.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

const router = stripComments(await Deno.readTextFile(new URL("./index.ts", import.meta.url)));

/** The files that test the connector path. Listed, not globbed: the inventory is the list. */
const CONNECTOR_TESTS: ReadonlyArray<string> = [
  "company_intent_order_test.ts",
  "agent/execution_mode_cases_test.ts",
  "agent/connector_surface_test.ts",
  "agent/connector_surface_read_test.ts",
  "agent/connector_read_turn_test.ts",
  "connector_retirement_test.ts",
  "connection_state_test.ts",
  "connection_context.test.ts",
  "approval_continuation_wiring_test.ts",
  "read_landed_test.ts",
  "../_shared/read_guard_wiring_test.ts",
];

type Decision = {
  /** What the router decides. */
  decision: string;
  /** The call the router makes for it. */
  routerCalls: string;
  /** A function that answers a similar question, and is not this decision's answer. */
  superseded?: string;
  /** Files allowed to use the superseded function to build an input, and why. */
  fixtures?: Record<string, string>;
};

const DECISIONS: ReadonlyArray<Decision> = [
  {
    decision: "a message asks for a connected app",
    routerCalls: "detectComposioToolkitRequestFromConversation(",
    superseded: "detectComposioToolkitRequest(",
    fixtures: {
      "connector_retirement_test.ts": "builds retireOwnAppConnector's input from one sentence, which is not the router's decision",
    },
  },
  { decision: "a message asks for more than one app", routerCalls: "detectComposioMultiReadRequest(" },
  { decision: "our own app is kept out of the vendor path", routerCalls: "retireOwnAppConnector(" },
  { decision: "a multi-read drops our own app", routerCalls: "retireOwnAppToolkits(" },
  { decision: "the connector tool stays on the surface", routerCalls: "keepConnectorToolsAvailable(" },
  { decision: "the connector surface is what the account actually has", routerCalls: "connectorSurface(" },
  { decision: "the tool note names the apps that exist", routerCalls: "connectorToolNote(" },
  { decision: "which apps are connected", routerCalls: "readConnectionState(" },
  { decision: "a read has landed", routerCalls: "connectorReadLanded(" },
  { decision: "a tool is a read of the same service", routerCalls: "sameServiceReadTool(" },
  { decision: "an approval is bound to this turn", routerCalls: "isConnectorApprovalBoundToRequest(" },
  { decision: "an approval claims a continuation of its own", routerCalls: "approvalContinuationId(" },
];

Deno.test("the router decides every connector decision with the function named here", () => {
  for (const entry of DECISIONS) {
    assert(
      router.includes(entry.routerCalls),
      `the router no longer calls ${entry.routerCalls} for "${entry.decision}": if the decision moved, move this row with it`,
    );
  }
});

Deno.test("no connector test computes a decision with a function the router does not call", async () => {
  const violations: string[] = [];
  for (const entry of DECISIONS) {
    if (!entry.superseded) continue;
    for (const file of CONNECTOR_TESTS) {
      const text = stripComments(await Deno.readTextFile(new URL(file, import.meta.url)));
      if (!text.includes(entry.superseded)) continue;
      if (entry.fixtures?.[file]) continue;
      violations.push(
        `${file} decides "${entry.decision}" with ${entry.superseded}, and the router decides it with ${entry.routerCalls}`,
      );
    }
  }
  assert(violations.length === 0, violations.join("\n"));
});

Deno.test("an allowance for a fixture names a file that is actually in the list", () => {
  // A stale allowance is how an allowlist rots: the file is renamed, the reason stays, and the next
  // test that uses the superseded function is covered by a line about something else.
  for (const entry of DECISIONS) {
    for (const file of Object.keys(entry.fixtures ?? {})) {
      assert(
        CONNECTOR_TESTS.includes(file),
        `the allowance for ${file} names a file that is not a connector test any more`,
      );
    }
  }
});
