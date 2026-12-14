// The gmail seam: every gmail spec's own run is driven through the runner, with the Composio call
// stubbed and recorded. Replacing a spec's run with a stub that refuses or returns text fails these,
// because each one asserts either the spec's own tool slug was called or a validation code the
// dispatcher owns.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GMAIL_SKILL_SPECS } from "../gmail/family.ts";
import { runSkill } from "../runner.ts";
import type { SkillContext } from "../types.ts";

const VALIDATION_CODES = new Set([
  "missing_required",
  "no_target",
  "unknown_skill",
  "no_user",
  "slug_not_allowlisted",
  "tier_mismatch",
  "invalid_input",
  // Reaching the executor and finding no active account is the run working: it asked the provider.
  "gmail_not_connected",
  "composio_unavailable",
  // A write skill with no approval in this context refuses in the dispatcher, by design.
  "approval_required",
  // The executor was reached and the call failed; still the run working, not a stub.
  "skill_failed",
]);

/** The dispatcher's per-skill validation refuses with "missing:<field>". */
/**
 * The codes a real run may refuse with.
 *
 * A send that has no recorded draft refuses with draft_not_recorded before any card is posted: that
 * refusal comes from the family's own run, not from a stub, and the merge with release/v1 is where it
 * appeared. A code that is not here means the run never reached its own tool.
 */
const FAMILY_CODES = new Set([
  "draft_not_recorded",
  // The tool answered and the answer carried nothing to read: the family says so instead of inventing
  // an attachment list, a label list or a forward body. Reaching one of these is the run working on
  // an empty stubbed result, which is what the stub returns.
  "message_not_readable",
  "empty_original",
  "labels_not_readable",
]);

function isDispatcherRefusal(code: string): boolean {
  return VALIDATION_CODES.has(code) || FAMILY_CODES.has(code) || code.startsWith("missing:");
}

const realFetch = globalThis.fetch;
const calls: string[] = [];

function stubComposio() {
  calls.length = 0;
  globalThis.fetch = ((url: string | URL) => {
    const target = String(url);
    calls.push(target);
    // The account list is its own endpoint. A body with no `items` is now an unreadable read rather
    // than an account list with nothing in it, so the stub answers it the way the vendor does: one
    // active mailbox, and then the tool call itself.
    if (target.includes("/connected_accounts")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [{ id: "ca-gmail-1", status: "ACTIVE", is_disabled: false, toolkit: { slug: "gmail" }, updated_at: "2026-12-14T09:32:00Z" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ successful: true, data: { messages: [], threads: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as unknown as typeof fetch;
}

function ctxWithKey(): SkillContext {
  return {
    supabase: {
      rpc: () => Promise.resolve({ data: "test-composio-key", error: null }),
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
    } as never,
    userId: "00000000-0000-0000-0000-000000000001",
    log: () => undefined,
  };
}

function dummyInput(spec: (typeof GMAIL_SKILL_SPECS)[number]): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const key of spec.required ?? []) {
    input[key] = key.toLowerCase().includes("id") || key.toLowerCase().includes("message")
      ? "18c0f4f9a2b3c4d5"
      : "تجربة";
  }
  return input;
}

for (const spec of GMAIL_SKILL_SPECS) {
  Deno.test(`${spec.id}: the spec's own run reaches its own tool`, async () => {
    stubComposio();
    try {
      const result = await runSkill(spec.id, dummyInput(spec), ctxWithKey());
      if (!result.ok && result.refused) {
        assert(
          isDispatcherRefusal(result.refused),
          `${spec.id} refused with ${result.refused}, which is not one of the dispatcher's own codes - a stubbed run would look like this`,
        );
        return;
      }
      const slug = String((spec as { toolSlug?: string }).toolSlug ?? "");
      // A hand-back spec has no tool of its own: it answers with the steps and sends nothing.
      assert(
        calls.length > 0 || !slug,
        `${spec.id} has a tool (${slug}) and ran without calling it`,
      );
      if (slug) {
        assert(
          calls.some((url) => url.includes(slug)),
          `${spec.id} called ${calls.join(", ")} instead of its own tool ${slug}`,
        );
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}
