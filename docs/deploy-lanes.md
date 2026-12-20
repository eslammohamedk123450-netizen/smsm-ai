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

   A rollback is still a deploy, so it goes through the same door. Since 16 Dec 2026 the gate record
   names the gate that produced it (`gate=<blob>` in the record line) and
   `scripts/deploy-functions.sh` requires that blob to be the gate at the commit being deployed, with
   the step count taken from `git show <rev>:scripts/gate.sh`. Records written before that change
   have no `gate=` field and are refused, and there are 49 of them, one for every commit gated up to
   then. So rolling back to a commit gated earlier needs one thing first:

   ```bash
   export SUPABASE_ACCESS_TOKEN=$(cat <the vault file that holds it>)
   scripts/deploy-functions.sh <slug> --rev <the commit you are rolling back to> --rollback
   ```

   That one command is the publish in the right order: it reads what is deployed and the points the
   function can go back to from `deploy_log`, runs the gate (with `--rollback`, so the gate knows the
   commit is allowed to sit outside `dev`), and deploys only if the gate is green. If you would rather
   see the gate's verdict before anything moves, run it first and read it:

   ```bash
   scripts/gate.sh --rev <the commit> --function <slug> --rollback   # about two minutes
   ```

   Budget about two minutes at 3am and run it. Do not call the vendor CLI directly to skip the wait: a
   rollback made outside the wrapper is the outage described below with an extra step.

   **The gate itself needs no token and no network.** (Precisely: "offline" here means it needs no token
   and does not go red without a network - not that it makes no network calls at all. In commit mode it
   still tries a `git fetch` of the refs it compares, and ignores a failure.) It reads the tree, `.git/deploy-shas.txt` and,
   for a rollback, `.git/rollback-points.txt`. Those two files are written by the publish, before the
   gate: `scripts/deploy-functions.sh` refreshes them from `deploy_log` as its step zero (it needs
   `SUPABASE_ACCESS_TOKEN`, or `SUPABASE_ACCESS_TOKEN_FILE`), and it runs the gate itself when the
   record is missing or older than the last change in what is deployed. On 20 Dec the file the live-tip
   step read was twelve hours old and named `ai-router` at `1c37ded9` while `cbad816b` was serving; the
   fix is the refresh in the publish, not a token in the gate. A full run is thirteen steps and about
   two minutes.

   **A publish has to come from `dev`, or from a branch already merged into it.** On 20 Dec the live
   tree had been three days outside `dev`, and a publish from `dev` would have dropped files that
   existed only on the live branch. The gate refuses a commit that is not in `dev` with
   `publishing from a branch that is not in dev - merge it first`.

   **In a rollback, the `gate=` blob in the record is not proof of which gate ran.** The gate takes the
   blob from the extracted tree, so `gate=` names the gate of the commit being rolled back to, not the
   gate that actually ran. That is old behaviour and it is consistent with the reader that checks the
   record (`deploy-functions.sh` compares against the same blob), but it means the line is not evidence
   in a rollback run. A line in the record that looks like proof and is not is worse than a missing one.

   **A rollback is the one exception, and it has to say so.** `--rollback` with `--function <slug>`
   lets a commit outside `dev` through only when its tree is a point `deploy_log` records as having
   served that function (resolved through `scripts/deploy-equivalents.txt` when the recorded sha is in
   no clone). Both halves are needed: the flag is the claim, the tree is the evidence. The record gets
   a `ROLLBACK <function> tree=... point=...` line, and the message says
   `rollback to a recorded point - allowed, and recorded as a rollback`.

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

## A write function cannot be used as a probe

On 15 Dec the deploy lane applied a guard to `suly_memory_write` and then called the function to find
out whether the guard was live. The migration had failed to apply, so the guard was not live - and the
call wrote a row into the account it was testing, with a blank source, which is the exact shape the
guard exists to refuse. The row was deleted by id a minute later and the owner's account was checked
and untouched, but the call itself was the damage.

To test whether a guard on a write is live, read the definition, not the behaviour:

```sql
select position('account memory needs a source' in prosrc) > 0 as guard
from pg_proc where proname = 'suly_memory_write';
```

`prosrc` costs nothing, writes nothing, and answers the question. A probe that calls a write function
answers the same question by writing, and when the guard is absent it leaves a row behind that nobody
asked for. This applies to every function whose name begins with a verb: read `prosrc`, `pg_get_functiondef`,
`proacl` or `pg_get_function_arguments` first, and call only when the call cannot write.

## The build id the probe answers is computed at deploy, from the tree being deployed

`scripts/inject-build-id.mjs` computes `scripts/router-build-id.mjs` over the checkout and writes one
generated line into the staged copy of `supabase/functions/ai-router/index.ts`:

```
Deno.env.set("ROUTER_BUILD_ID", "<sha256 of the router and shared tree>");
```

The deploy runs it, not a person, and the line is never committed. That ordering is what makes the
number checkable: the digest covers the sources, so a line that lived in the repository would be
inside its own digest and nobody could recompute it. Anyone with the commit can run

```bash
node scripts/router-build-id.mjs
```

in a clean checkout and get the number the live function answers. If they get a different number, the
probe is decoration and the deploy is not what the repo says it is.

The injector refuses rather than writes a placeholder: a generator that returns something that is not
a sha256, or a staged entry that already carries an id, both exit non-zero and deploy nothing.
