# MERGE-NOTES: integrating `feat/integration-policy`

For whoever resolves the merge. Read this before touching a conflict. Branch base: `d83e44d`.

## 1. Conflict zones, and what the union looks like

**`supabase/functions/ai-router/index.ts`** is the main one, in two places.
- The agent branch, where the connector verdict is computed and the tools are offered. Union: one
  `evaluateIntegrationGate` call there, the one on this branch, passing `objectRef` and
  `confirmedObjectRef` from the request body.
- `executeToolImplementation`. Union: one gate call inside the `connected_app.write` block, then the
  write branch keeps this branch's approved-payload route (`runComposioApprovedWriteTask`) for a
  request that carries `connector_approval_payload`, and the free-text route only when it does not.
  Do not keep two gates and do not keep two payload comparisons.

**`_shared/integration_policy.ts`** and **`_shared/approved_payload_arguments.ts`**: one canonical
form and one set of refusals may survive. If the other side added its own, keep this branch's and
delete theirs. Two canonical forms is the failure this merge can cause.

**`_shared/composio.ts`**: this branch adds `runComposioApprovedWriteTask` and `APPROVED_WRITE_SLUGS`.
Union: one approved-write path (this one), with the other side's slug allowlists merged into the
existing allowlist sets, not beside them.

**`_shared/connector_families/`** is a new directory and should not conflict. If the other side
declared field mappings, they move into these per-family modules, one declaration per family per
slug. A mapping outside these files must not survive the merge.

**`_shared/canonical_payload.fixtures.json`**: additive. Take the union of `cases`, `equivalent` and
`different`, and keep exactly one `shapes` block and one `mappings` block.

**`docs/integration-permissions.md`**: this branch's is the doctrine of record. Keep it whole.

**`supabase/deploy-artifacts/ai-router.bundle.js`**: never hand-resolve. Rebuild after the merge with
`npm run bundle:ai-router`.

**`deno.lock`**: take neither side's rewrite. This branch restored it to the base revision.

**`apps/mobile/src/features/chat/chat-service.ts`**: not touched on this branch. The client side of
this merge is the other lane's.

## 2. Two request fields the client must send

- `connector_approval_object`: the preview's `object`, echoed byte for byte. Not a string the client
  builds: the server owns it.
- `connector_confirm_object`: the user's second yes, naming that same `object`.

The preview the response carries is `connector_approval_preview`: `{ payload, object, object_display,
effect, question, request_id }`. `object` binds and is echoed; `object_display` is the sentence the
question says and is never compared; `request_id` is the id the approval is bound to. Render
`question` as it arrives, and take the id from here rather than from the top-level response: a
binding read from two places will one day be read from the wrong one.

Until both fields arrive, every destructive action refuses with `destructive_confirmation_required`.
That is correct behaviour, not a bug to work around. Do not soften it to make a delete run.

## 3. Four refusal reasons a caller must be able to show a user

| Reason | What the user is being told |
| --- | --- |
| `destructive_object_unnamed` | the card never named the exact object, so nothing can be confirmed |
| `destructive_confirmation_required` | the approval is in, the second yes is not |
| `destructive_confirmation_mismatch` | the second yes named a different object |
| `payload_changed_since_approval` | what would run is not what the card showed |

Each comes with an Arabic line already built (`destructiveConfirmationQuestion`, `payloadRefusalReply`,
`argumentRefusalReply`), so a caller shows the string rather than writing its own. The field-level
refusals (`missing_field`, `unknown_field`, `unknown_field_value`, `field_not_in_schema`,
`missing_required_argument`, `schema_unavailable`) also arrive with their line.

## 4. The one line to keep

**The gate is the thing a merge resolution must not bypass.** Every write goes through
`evaluateIntegrationGate` before it is offered and again before it executes; a resolution that
reaches the vendor call without both is a regression no test on either side will catch for you.
