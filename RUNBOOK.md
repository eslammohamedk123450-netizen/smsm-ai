# Runbook

Operational notes for whoever works on this database next. Read this before you open a table.

**Every line in this file is built from reading the tree or the database, and says which.**
If a line cannot say where it came from, it does not belong here.

- **tree** = the repository at `dev`, searched with `rg` over a clean checkout.
- **db** = the live project, read from `pg_class`, `pg_proc`, `pg_policy` and `has_table_privilege`.
- **limit on every function link below:** a function is tied to a table by its body naming the table, and a
  function is tied to the client by being executable by `authenticated` or being called from one that is.
  Dynamic SQL hides a link, and a common word in a body can invent one. A "no client path" row means
  **no path was found**, not that none exists.

## Closed by default

**114 of the 239 tables with RLS enabled have zero policies and no `select` for `authenticated`.**
That is deliberate. A direct `select` from a client fails with `42501 permission denied`, and that is the
correct answer, not a bug to fix.

**The rule:** a client reaches data through a `SECURITY DEFINER` function, never through a table grant.
If a feature needs to read a closed table from the app, the change is a new function that returns only the
rows the caller owns. It is not `grant select`.

To check any table yourself:

```sql
select c.relname,
       (select count(*) from pg_policy p where p.polrelid = c.oid) as policies,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_sel
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity;
```

A closed table shows `policies = 0` and `auth_sel = false`. If `auth_sel` comes back true, someone granted
access; the object's live definition is the proof, and a ledger row is only a claim.

## Tables a client can reach (61)

The entry point is the function `authenticated` may execute. `a -> b` means the client calls `a`, which
calls `b`, which touches the table. Source: **db** (`pg_proc` bodies + execute privileges).

| table | client path |
| --- | --- |
| `ai_model_capability_evidence` | `suly_admin_list_model_capability_evidence()`; `suly_admin_save_model_capability_evidence()`; `suly_admin_save_unified_model_capability()`; `suly_sync_legacy_capability_to_registry()` |
| `ai_provider_lifecycle_snapshots` | `suly_admin_set_provider_lifecycle_v2()` |
| `ai_providers` | `suly_admin_custom_page_source()`; `suly_admin_delete_provider()`; `suly_admin_list_archived_providers()`; `suly_admin_list_media_model_capability_evidence()`; `suly_admin_list_providers()`; `suly_admin_list_unified_model_capabilities()`; `suly_admin_save_image_generation_model()`; `suly_admin_save_route_models()`; `suly_admin_set_media_model_price()`; `suly_admin_set_provider_lifecycle_v2()`; `suly_admin_update_provider()`; `suly_list_available_chat_models()`; `suly_order_row_must_resolve()` -> `suly_model_is_keyed()`; `suly_provider_catalog()`; `suly_provider_identity()`; `suly_set_model_settings()` |
| `app_settings` | `suly_daily_limits()`; `suly_product_mode()` |
| `brain_usage_daily` | `cancel_agent_task_job()` -> `brain_finalize_usage()` |
| `brain_usage_events` | `cancel_agent_task_job()` -> `brain_finalize_usage()`; `cancel_agent_task_job()` |
| `cloudinary_integration_settings` | `suly_admin_cloudinary_status()`; `suly_admin_set_cloudinary_url()` |
| `composio_integration_settings` | `suly_admin_composio_status()`; `suly_admin_set_composio_api_key()` |
| `connection_requests` | `suly_connection_requests_self()`; `suly_my_connection_asks()`; `suly_request_connection()`; `suly_respond_connection()`; `suly_withdraw_connection_ask()` |
| `connections` | `suly_connections_self()`; `suly_remove_connection()`; `suly_request_connection()`; `suly_respond_connection()` |
| `course_lessons` | `suly_course_complete_self()`; `suly_course_self()`; `suly_courses_self()` |
| `invite_allowances` | `suly_accept_invite()`; `suly_accept_invite()` -> `suly_grant_invites()`; `suly_invite_allowance_self()`; `suly_invite_code_state()`; `suly_create_invite()` -> `suly_my_invite_link_for()` |
| `invite_code_state_attempts` | `suly_invite_code_state()` |
| `invite_joins` | `suly_accept_invite()`; `suly_invite_allowance_self()`; `suly_invite_reward_self()`; `suly_invites_self()`; `suly_mark_invites_seen()` |
| `invite_probes` | `suly_invite_state_public()` |
| `invite_settings` | `suly_accept_invite()` |
| `invites` | `suly_accept_invite()`; `suly_create_invite()`; `suly_invite_code_state()`; `suly_invite_state_public()`; `suly_invites_self()`; `suly_create_invite()` -> `suly_my_invite_link_for()` |
| `language_courses` | `suly_course_complete_self()`; `suly_course_delete_self()`; `suly_course_self()`; `suly_courses_self()` |
| `mail_rules` | `suly_mail_rule_create()` -> `suly_mail_rule_create_for()`; `suly_mail_rule_delete()` -> `suly_mail_rule_delete_for()`; `suly_mail_rule_edit()` -> `suly_mail_rule_edit_for()`; `suly_mail_rule_state()` -> `suly_mail_rule_state_for()`; `suly_mail_rules_self()` -> `suly_mail_rules_for()` |
| `service_key_health` | `suly_key_health_check_now()`; `suly_key_health_lists()`; `suly_service_key_health_sync_entry()` |
| `service_key_health_events` | `suly_key_health_recent_events()` |
| `service_key_health_notices` | `suly_key_health_pending_notices()` |
| `skill_billing_modes` | `suly_skill_billing_modes()`; `suly_skill_gate()` |
| `study_answers` | `suly_study_material_self()`; `suly_study_materials_self()` |
| `study_materials` | `suly_study_delete_self()`; `suly_study_material_self()`; `suly_study_materials_self()` |
| `study_questions` | `suly_study_material_self()`; `suly_study_materials_self()` |
| `study_sessions` | `suly_study_material_self()` |
| `suly_admin_custom_page_versions` | `suly_admin_list_custom_page_versions()`; `suly_admin_restore_custom_page_version()`; `suly_admin_save_custom_page()` |
| `suly_admin_custom_pages` | `suly_admin_list_custom_pages()`; `suly_admin_restore_custom_page_version()`; `suly_admin_save_custom_page()` |
| `suly_admins` | `suly_admin_set_user_banned()`; `suly_admin_update_provider()`; `suly_is_admin()` |
| `suly_agent_personas` | `suly_agent_persona_self()` -> `suly_agent_persona_for()`; `suly_agent_persona_set()` -> `suly_agent_persona_set_for()`; `suly_onboarding_save()`; `suly_onboarding_self()` |
| `suly_corner_films` | `suly_corner_film_self()`; `suly_corner_film_set_self()` |
| `suly_corner_games` | `suly_corner_games_self()`; `suly_corner_record_self()` |
| `suly_corner_sessions` | `suly_corner_record_self()`; `suly_corner_session_clear_self()`; `suly_corner_session_get_self()`; `suly_corner_session_save_self()` |
| `suly_daily_credit_grants` | `suly_claim_daily_credits()` |
| `suly_goal_checkins` | `suly_goal_checkin()` -> `suly_goal_checkin_for()`; `suly_goal_self()` -> `suly_goal_for()`; `suly_goals_self()` -> `suly_goals_for()` |
| `suly_goals` | `suly_goal_checkin()` -> `suly_goal_checkin_for()`; `suly_goal_create()` -> `suly_goal_create_for()`; `suly_goal_update()` -> `suly_goal_update_for()`; `suly_goals_self()` -> `suly_goals_for()` |
| `suly_media_model_capability_evidence` | `suly_admin_list_media_model_capability_evidence()`; `suly_admin_save_image_generation_model()`; `suly_admin_save_media_model_capability_evidence()`; `suly_admin_save_unified_model_capability()` |
| `suly_model_order` | `suly_admin_route_order()`; `suly_route_assignments_deprecated()` |
| `suly_profiles` | `suly_accept_invite()`; `suly_admin_grant_feature()`; `suly_admin_grant_subscription()`; `suly_admin_set_user_banned()`; `suly_admin_update_provider()`; `suly_am_i_admitted()`; `suly_claim_daily_credits()`; `suly_connection_requests_self()`; `suly_connections_self()`; `suly_contributions_community()`; `suly_effective_subscription_tier()`; `suly_my_display_name()`; `suly_my_feature_status()`; `suly_onboarding_save()`; `suly_onboarding_self()`; `suly_request_connection()`; `suly_set_conversation_pinned()`; `suly_upsert_my_profile()` |
| `suly_project_admins` | `suly_work_list_self()`; `suly_work_slice()` |
| `suly_provider_key_placement_settings` | `suly_admin_set_placement_mode()` |
| `suly_user_request_limit_settings` | `suly_admin_set_default_request_limit()`; `suly_admin_set_user_request_limit()` |
| `suly_user_request_limits` | `suly_admin_set_user_request_limit()` |
| `suly_work_log` | `suly_work_list_self()`; `suly_work_slice()` |
| `suly_work_state` | `suly_work_slice()` |
| `supabase_connections` | `suly_supabase_connection_status()`; `suly_supabase_connection_status()` |
| `tavily_integration_settings` | `suly_admin_set_tavily_api_key()`; `suly_admin_tavily_status()` |
| `telegram_chats` | `suly_site_chat_thread()` -> `suly_account_conversation()` |
| `telegram_link_codes` | `suly_telegram_link_code_create()`; `suly_telegram_link_code_state()` |
| `telegram_links` | `suly_telegram_link_self()`; `suly_telegram_unlink_self()` |
| `user_daily_usage` | `suly_daily_quota_self()` |
| `user_task_runs` | `suly_task_detail()` -> `suly_task_detail_for()`; `suly_task_run_now()` -> `suly_task_run_now_for()` |
| `user_tasks` | `suly_task_create()` -> `suly_task_create_for()`; `suly_task_delete()` -> `suly_task_delete_for()`; `suly_task_detail()` -> `suly_task_detail_for()`; `suly_task_edit()` -> `suly_task_edit_for()`; `suly_task_run_now()` -> `suly_task_run_now_for()`; `suly_task_state()` -> `suly_task_state_for()`; `suly_tasks_self()` -> `suly_tasks_for()` |
| `user_vault_deposit_parties` | `suly_vault_issue_deposit_party()`; `suly_vault_list_deposit_parties_self()`; `suly_vault_list_deposits_self()`; `suly_vault_revoke_deposit_party()` |
| `user_vault_deposits` | `suly_vault_adopt_deposit()`; `suly_vault_discard_deposit()`; `suly_vault_list_deposits_self()` |
| `user_vault_entries` | `suly_key_health_lists()`; `suly_vault_adopt_deposit()`; `suly_vault_answer_permission()`; `suly_vault_delete_self()`; `suly_vault_issue_handoff()`; `suly_vault_list_grants_self()`; `suly_vault_list_permission_requests_self()`; `suly_vault_list_self()`; `suly_vault_preview_permission()`; `suly_vault_redeem()`; `suly_vault_request_permission()` -> `suly_vault_request_permission_internal()` |
| `user_vault_grants` | `suly_vault_answer_permission()`; `suly_vault_entries_adoption_grants()` -> `suly_vault_grant_adopted_actions()`; `suly_vault_list_grants_self()`; `suly_vault_revoke_grant()` |
| `user_vault_handoffs` | `suly_vault_issue_deposit_party()`; `suly_vault_issue_handoff()`; `suly_vault_open_handoff()`; `suly_vault_preview_handoff()` |
| `user_vault_links` | `suly_vault_delete_self()`; `suly_vault_issue_link()` -> `suly_vault_issue_link_internal()`; `suly_vault_preview_link()`; `suly_vault_redeem()`; `suly_vault_revoke_link()` |
| `user_vault_permission_requests` | `suly_vault_answer_permission()`; `suly_vault_list_permission_requests_self()`; `suly_vault_preview_permission()`; `suly_vault_request_permission()` -> `suly_vault_request_permission_internal()` |

## Tables with no client path (53)

Reached only by the server, with the service key: edge functions, cron, operator scripts. The middle
column is what the database says names the table; the last column is whether the tree mentions it at all.

| table | functions in the database that name it | tree refs |
| --- | --- | --- |
| `agent_job_claims` | `suly_claim_agent_job()`, `suly_release_agent_job_claim()` | 3 |
| `agent_step_usage` | `finalize_agent_task_step_usage()`, `finalize_agent_task_usage()`, `record_agent_step_usage()` | 14 |
| `agent_tool_execution_checkpoints` | `claim_agent_tool_execution()`, `complete_agent_tool_execution()` | 3 |
| `brain_attempt_logs` | none | 4 |
| `company_prices` | none | 2 |
| `deploy_log` | none | 22 |
| `document_summary_parts` | `claim_document_summary_parts()`, `finish_document_summary_part()`, `seed_document_summary_parts()` | 9 |
| `engine_runtime_catalog` | `approve_engine_collaboration_handoff()`, `create_engine_collaboration_handoff()` | **0 - not named in the tree** |
| `github_app` | `suly_github_app_config()`, `suly_github_app_store()` | 14 |
| `github_connect_states` | `suly_github_state_claim()`, `suly_github_state_create()` | 3 |
| `github_connections` | `suly_github_connection_mark_revoked()`, `suly_github_connection_read()`, `suly_github_connection_save()`, `suly_github_connection_status()` | 3 |
| `hermes_delegation_outbox` | `cancel_hermes_delegation_outbox_on_parent_cancel()`, `claim_hermes_delegation_plan()`, `claim_task_step()`, `complete_hermes_delegation_plan()`, `enqueue_completed_hermes_delegation_plan()`, `fail_hermes_delegation_plan()`, `maybe_queue_engine_parent_continuation()` | 1 |
| `mail_rule_alerts` | `suly_mail_alert_record()`, `suly_mail_alert_take()` | 1 |
| `memory_rekey_archive` | none | 3 |
| `migration_sources` | none | 5 |
| `nova_client_errors` | none | **0 - not named in the tree** |
| `nova_conversations` | none | **0 - not named in the tree** |
| `nova_messages` | none | **0 - not named in the tree** |
| `nova_owner_pin_auth` | `nova_record_pin_failure()` | **0 - not named in the tree** |
| `nova_owner_profile_memory` | none | 1 |
| `nova_owner_sessions` | none | **0 - not named in the tree** |
| `nova_rate_limit_buckets` | `nova_consume_rate_limit()` | 1 |
| `nova_speech_provider_keys` | none | **0 - not named in the tree** |
| `nova_speech_settings` | none | **0 - not named in the tree** |
| `project_file_revisions` | `capture_project_file_revision()` | **0 - not named in the tree** |
| `published_sites` | none | **0 - not named in the tree** |
| `service_key_health_settings` | `suly_service_record_key_health()` | 2 |
| `suly_cleanup_backups` | `suly_cleanup_daily()` | 3 |
| `suly_cleanup_runs` | `suly_cleanup_daily()` | 5 |
| `suly_cleanup_settings` | `suly_cleanup_daily()` | 5 |
| `suly_client_failures` | `suly_purge_client_failures()` | **0 - not named in the tree** |
| `suly_company_memory` | `suly_memory_context()` | 12 |
| `suly_connector_failures` | `suly_record_connector_failure()` | 4 |
| `suly_direct_loop` | none | 7 |
| `suly_key_allowance` | `suly_order_candidates()` | 3 |
| `suly_model_score` | `suly_order_candidates()`, `suly_service_model_order()` | 7 |
| `suly_order_decision` | `suly_service_model_order()` | 8 |
| `suly_project_rules` | none | 3 |
| `suly_provider_key_placement_notices` | `suly_service_record_placement_notice()` | 3 |
| `suly_request_consumption` | `suly_order_candidates()`, `suly_service_record_consumption()` | 3 |
| `suly_self_memory` | `suly_memory_context()` | 15 |
| `suly_turn_failures` | `suly_cleanup_daily()`, `suly_close_stranded_workspaces()` | 24 |
| `supabase_oauth_app` | `suly_supabase_app_config()`, `suly_supabase_app_store()` | 4 |
| `supabase_oauth_states` | `suly_supabase_state_claim()`, `suly_supabase_state_create()` | 4 |
| `telegram_code_attempts` | none | 3 |
| `telegram_deliveries` | `suly_claim_telegram_delivery()` | 12 |
| `telegram_handoff_codes` | none | **0 - not named in the tree** |
| `telegram_link_requests` | none | 3 |
| `telegram_updates_seen` | `suly_claim_telegram_update()` | 3 |
| `telegram_user_sessions` | none | 6 |
| `tool_execution_logs` | `suly_cleanup_daily()` | 16 |
| `user_vault_deposit_tokens` | `suly_vault_deposit_form()`, `suly_vault_deposit_session()` | **0 - not named in the tree** |
| `vault_reader_allowlist` | `suly_vault_reader_findings()` | **0 - not named in the tree** |

### Rows that need a second look

**20 closed tables have no `create table` anywhere in the tree.** The migrations in the repository do not
produce them. They exist in the database, and database functions or app code use them, so whatever created
them is outside the tree. Until that is known, the tree is not the source of truth for their shape.

This is a different question from the two lists above: those say who reaches a table, this one says where the
table comes from. Some tables appear in both.

| table | functions in the database that name it | where the name appears in the tree |
| --- | --- | --- |
| `ai_providers` | `suly_admin_add_provider()`, `suly_admin_custom_page_source()`, `suly_admin_delete_provider()`, `suly_admin_list_archived_providers()`, `suly_admin_list_media_model_capability_evidence()` +17 more | `./supabase/functions/ai-router/index.ts` +89 more |
| `engine_runtime_catalog` | `approve_engine_collaboration_handoff()`, `create_engine_collaboration_handoff()` | **nowhere** |
| `hermes_delegation_outbox` | `cancel_hermes_delegation_outbox_on_parent_cancel()`, `claim_hermes_delegation_plan()`, `claim_task_step()`, `complete_hermes_delegation_plan()`, `enqueue_completed_hermes_delegation_plan()` +2 more | `./supabase/MIGRATION_HISTORY.md` |
| `invite_probes` | `suly_invite_state_public()` | **nowhere** |
| `nova_client_errors` | **none** | **nowhere** |
| `nova_conversations` | **none** | **nowhere** |
| `nova_messages` | **none** | **nowhere** |
| `nova_owner_pin_auth` | `nova_record_pin_failure()` | **nowhere** |
| `nova_owner_profile_memory` | **none** | `./supabase/MIGRATION_HISTORY.md` |
| `nova_owner_sessions` | **none** | **nowhere** |
| `nova_rate_limit_buckets` | `nova_consume_rate_limit()` | `./supabase/MIGRATION_HISTORY.md` |
| `nova_speech_provider_keys` | **none** | **nowhere** |
| `nova_speech_settings` | **none** | **nowhere** |
| `project_file_revisions` | `capture_project_file_revision()` | **nowhere** |
| `published_sites` | **none** | **nowhere** |
| `suly_client_failures` | `suly_purge_client_failures()` | **nowhere** |
| `telegram_handoff_codes` | **none** | **nowhere** |
| `tool_execution_logs` | `suly_cleanup_daily()` | `./supabase/functions/ai-router/index.ts` +15 more |
| `user_vault_deposit_tokens` | `suly_vault_deposit_form()`, `suly_vault_deposit_session()` | **nowhere** |
| `vault_reader_allowlist` | `suly_vault_reader_findings()` | **nowhere** |

`ai_providers` and `tool_execution_logs` are the loudest: app code reads and writes them from many files, and
no migration in the tree creates either one. The `nova_*` tables and `published_sites` are the quietest:
nothing in the tree names them at all.

Before deleting or writing to one of these, find out who created it. A table with no `create table` in the
tree was made outside the tree, and the reason is not recorded anywhere else.

## Two tables worth naming

### `user_tasks`

Closed on purpose. The app reads reminders through `suly_tasks_self()`, which calls `suly_tasks_for()`
and returns only the caller's rows. A grant on the table was added and reverted on 2026-12-21: it was
never needed, no migration file or ledger row survived it, and the direct select failing with `42501`
is the design. `supabase/tests/user_tasks_stays_closed_regression.sql` guards it.

### `published_sites`

Exists in the database with 0 rows. **The tree has no `create table`, no writer and no reader for it** -
the only place the name appeared was this file. It was created outside the tree, by hand, and nothing in
the repository knows about it.

## Changed on 2026-12-21

- `telegram_deliveries.message_id` dropped (migration `20261220133000`), rollback and guard test shipped.
- `user_tasks` grant and policy added, then reverted: no migration file, no ledger row.
