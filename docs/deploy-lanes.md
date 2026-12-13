# Deploy lanes: who may deploy a shared runtime function

Written after the 02:00 outage on 13 Dec 2026, when a feature lane deployed `ai-router` itself.

## The rule

1. **One lane deploys each shared runtime function.** `ai-router`, `brain-router`,
   `agent-task-scheduler`, `agent-task-worker`, `telegram-webhook`, `media-gateway` and the rest of
   the shared functions belong to the deploy lane. No other lane calls a function deploy endpoint,
   whatever credentials it happens to hold.
2. **A feature lane ends at a pushed branch with green tests.** Its deliverable is the commit plus a
   one-line deploy request: which function, which commit, what changed, and how to verify it. The
   deploy lane deploys, verifies, and reports the version it left running.
3. **Nothing is deployed as a pre-bundled artifact.** Functions deploy from source so the platform
   bundles them. `supabase/deploy-artifacts/*.bundle.js` exists so CI can prove the bundle still
   builds; it is not a deployable file. A pre-bundled file uploaded through the API boots locally
   under Deno and then fails on the platform with `BOOT_ERROR`, which is exactly how the router went
   down.
4. **A broken deploy is undone, not fixed forward.** Roll back to the last version that served,
   confirm it answers, and only then work out why. Restoring the source of the previous commit
   through the CLI is the rollback that worked.

## What went wrong, in one paragraph

The tasks lane needed new skills inside `ai-router`, treated "merged" as "deployed", and pushed the
committed bundle into the function through the management API. The bundle does not boot on the
platform, so the app chat and the bot were dead for about ten minutes, and the attempts to fix it
forward made it worse. The fix was to deploy the previous commit's source and verify with one real
request.

## The deploy that works

```bash
# from a tree that holds only what the function needs: drop *.test.ts, tests/ and fixtures/
SUPABASE_ACCESS_TOKEN=… npx supabase@2 functions deploy <slug> --project-ref <ref> --use-api
```

Then verify with a real signed-in call before saying it is live. `deno_version` in
`supabase/config.toml` must be the numeric form the CLI accepts (`deno_version = 2`); the old string
form stops the CLI before it reads anything else.

## A page is served from the site, never from a function

User-facing pages live on suly.cloud (marketing/solina, published to the domain by a marker). A page
calls the edge functions for data; it is never itself served by one.

The reason is the gateway, not taste. Supabase's edge gateway serves every route under
/functions/v1 with `Content-Type: text/plain` and a sandbox Content-Security-Policy, so an HTML page
returned from a function reaches the browser as source code: no styles, no script, no working
button, and Arabic text rendered as mojibake. The Telegram /link page was exactly that - it was
rendered inside telegram-webhook, and on every phone the person saw a wall of HTML instead of a
button to link their account.

So the split is: the site holds the page, the function holds the data. `/link/` is a page under
marketing/solina and calls telegram-webhook's `/link/complete` for the result; the function's own
`/link` route answers with a 302 to the page, so links already sitting in old chats land somewhere
usable.

A page that moves for this reason is published like any other page: it ships when a marker commit
carrying `.publish/approve` lands, and not before.
