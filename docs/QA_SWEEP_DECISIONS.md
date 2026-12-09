# QA sweep: decisions needed

Written by the QA sweep lane (branch `feat/qa-sweep`, off `9335ce4`). Read-only evidence from the live project `razvryvazmqvvqkzetuo` via `pg_proc`, `pg_class`, `information_schema` and `supabase_migrations`, plus a walk of the deployed build as the QA account.

Every item below is a database or product decision, not a code fix. Each line says what it is, what leaving it costs, and whose call it is. "His" means the app owner; "ours" means the build lanes.

## The list

- **A. The app calls 33 functions and 11 tables its database does not have.** Cost of leaving it: most screens fail, and no client change can fix it, because the first read on those screens 404s. His call: which way we close the gap.
- **B. The project is shared with other products, so the repo's 116 unapplied migrations cannot be replayed.** Live tables include `nova_*`, `hermes_*`, `opencode_*`, `engine_*` and `conversations_nova_legacy`; 71 applied migrations do not exist in the repo. Cost of leaving it: the drift keeps growing and every new screen ships against a schema nobody can rebuild. His call: targeted additive SQL for the objects the app needs, a dedicated project for this app, or a baseline-and-squash reconciliation.
- **C. `public.suly_profiles` has RLS disabled and no grants at all.** Cost of leaving it: nobody can read it today, and the first grant anyone adds exposes every user's profile row. His call: RLS and policies land before any grant, and a shared table needs his yes before we touch it.
- **D. `claim_rewarded_ad` and `suly_claim_daily_credits` do not exist.** Cost of leaving it: a user who watches a rewarded ad is credited nothing, and the daily credit grant silently never runs. His call, because it is money-adjacent.
- **E. `authenticated` has no SELECT on `agent_task_jobs`.** Cost of leaving it: no user can see their task history at all, ever. Ours to apply (the migration is in the repo, unapplied), blocked on the database decision in B.
- **F. Missing RPCs: `suly_list_available_chat_models`, `suly_media_list_self`, `suly_media_attach`, `suly_my_feature_resources`, `suly_upsert_my_profile`.** Cost of leaving it: the chat model picker, the media library, HIMS resources and profile-record sync all fail at their first call. Ours to write, blocked on B.
- **G. `suly_support_replies` does not exist.** Cost of leaving it: a user can open a support ticket and never see a reply. Ours to write, blocked on B.
- **H. Admin screens still broken after the add-key work: provider enable/disable, archive, delete, custom pages, unified registry, pricing, user ban, friction and feedback summaries.** Cost of leaving it: the add-key path works and every button around it does not, so an admin can add a provider and cannot manage it. Ours, after A and B.

## Confirmed against the deployed build, 2026-12-09 13:42 UTC

Both screens were re-walked after `11bba28` (the sibling lane's plans fix) was already inside `origin/release/v1` and deployed.

- **Plans screen** still shows "تعذر تحميل الباقات. حاول مرة أخرى." The failing read is the plans query itself, not the feature table: `subscription_plans` in the live database has no `currency` and no `sort_order` column, and both the primary select and the legacy fallback select name them and order by `sort_order`, so PostgREST rejects the query (42703, column does not exist). `subscription_plan_features` is missing as well (404, PGRST205), but that failure sits behind the first one.
- **Media library** still shows "تعذر تحميل مكتبة الوسائط." `suly_media_list_self` does not exist in `public` at all (404, PGRST202), and that is the first read the screen makes. `suly_media_folders`, `suly_media_favorites` and `suly_media_asset_folders` are all absent (404, PGRST205 each).

## What the branch does not claim

The client fixes on this branch stop a secondary read from taking a healthy screen down. They do not restore either screen above, because in both cases the primary read is the broken one. Both screens are expected to come back once the objects in A, B and F exist, and the re-walk happens after that.
