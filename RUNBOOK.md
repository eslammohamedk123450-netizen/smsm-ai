# Runbook

Operational notes for whoever works on this database next. Read this before you open a table.

## Closed-by-default tables

**114 tables in `public` have RLS enabled and zero policies.** That is deliberate, not an oversight.
`authenticated` and `anon` hold no table privileges on them, so a direct `select` from a client fails with
`42501 permission denied`. That is the correct answer, not a bug to fix.

**The rule:** a client reaches data through a `SECURITY DEFINER` function, never through a table grant.
If a feature needs to read a closed table from the app, the change is a new function that returns only the
rows the caller owns. It is not `grant select`.

To check the state of any table:

```sql
select c.relname,
       (select count(*) from pg_policy p where p.polrelid = c.oid) as policies,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_sel
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity;
```

A closed table shows `policies = 0` and `auth_sel = false`. If `auth_sel` comes back true, someone granted
access; the object's live definition is the proof, a migration row in the ledger is only a claim.

## Where the client is supposed to go

The 55 tables below have at least one `SECURITY DEFINER` function in `public` that `authenticated` may execute.
That function is the legitimate path. (Mapping is by the function body naming the table.)

| table | client path |
| --- | --- |
| `ai_model_capability_evidence` | `suly_admin_list_model_capability_evidence()`, `suly_admin_save_model_capability_evidence()`, `suly_admin_save_unified_model_capability()`, `suly_sync_legacy_capability_to_registry()` |
| `ai_provider_lifecycle_snapshots` | `suly_admin_set_provider_lifecycle_v2()` |
| `ai_providers` | `suly_admin_custom_page_source()`, `suly_admin_delete_provider()`, `suly_admin_list_archived_providers()`, `suly_admin_list_media_model_capability_evidence()`, `suly_admin_list_providers()`, `suly_admin_list_unified_model_capabilities()`, `suly_admin_save_image_generation_model()`, `suly_admin_save_route_models()`, `suly_admin_set_media_model_price()`, `suly_admin_set_provider_lifecycle_v2()`, `suly_admin_update_provider()`, `suly_list_available_chat_models()`, `suly_provider_catalog()`, `suly_provider_identity()`, `suly_set_model_settings()` |
| `app_settings` | `suly_daily_limits()`, `suly_product_mode()` |
| `brain_usage_events` | `cancel_agent_task_job()` |
| `cloudinary_integration_settings` | `suly_admin_cloudinary_status()`, `suly_admin_set_cloudinary_url()` |
| `composio_integration_settings` | `suly_admin_composio_status()`, `suly_admin_set_composio_api_key()` |
| `connection_requests` | `suly_connection_requests_self()`, `suly_my_connection_asks()`, `suly_request_connection()`, `suly_respond_connection()`, `suly_withdraw_connection_ask()` |
| `connections` | `suly_connections_self()`, `suly_remove_connection()`, `suly_request_connection()`, `suly_respond_connection()`, `suly_supabase_connection_status()` |
| `course_lessons` | `suly_course_complete_self()`, `suly_course_self()`, `suly_courses_self()` |
| `invite_allowances` | `suly_accept_invite()`, `suly_invite_allowance_self()`, `suly_invite_code_state()` |
| `invite_code_state_attempts` | `suly_invite_code_state()` |
| `invite_joins` | `suly_accept_invite()`, `suly_invite_allowance_self()`, `suly_invite_reward_self()`, `suly_invites_self()`, `suly_mark_invites_seen()` |
| `invite_probes` | `suly_invite_state_public()` |
| `invite_settings` | `suly_accept_invite()` |
| `invites` | `suly_accept_invite()`, `suly_create_invite()`, `suly_invite_code_state()`, `suly_invite_state_public()`, `suly_invites_self()` |
| `language_courses` | `suly_course_complete_self()`, `suly_course_delete_self()`, `suly_course_self()`, `suly_courses_self()` |
| `mail_rules` | `suly_mail_rules_self()` |
| `service_key_health` | `suly_key_health_check_now()`, `suly_key_health_lists()`, `suly_key_health_pending_notices()`, `suly_key_health_recent_events()`, `suly_service_key_health_sync_entry()` |
| `service_key_health_events` | `suly_key_health_recent_events()` |
| `service_key_health_notices` | `suly_key_health_pending_notices()` |
| `skill_billing_modes` | `suly_skill_billing_modes()`, `suly_skill_gate()` |
| `study_answers` | `suly_study_material_self()`, `suly_study_materials_self()` |
| `study_materials` | `suly_study_delete_self()`, `suly_study_material_self()`, `suly_study_materials_self()` |
| `study_questions` | `suly_study_material_self()`, `suly_study_materials_self()` |
| `study_sessions` | `suly_study_material_self()` |
| `suly_admin_custom_page_versions` | `suly_admin_list_custom_page_versions()`, `suly_admin_restore_custom_page_version()`, `suly_admin_save_custom_page()` |
| `suly_admin_custom_pages` | `suly_admin_list_custom_pages()`, `suly_admin_restore_custom_page_version()`, `suly_admin_save_custom_page()` |
| `suly_admins` | `suly_admin_set_user_banned()`, `suly_admin_update_provider()`, `suly_is_admin()` |
| `suly_agent_personas` | `suly_onboarding_save()`, `suly_onboarding_self()` |
| `suly_corner_films` | `suly_corner_film_self()`, `suly_corner_film_set_self()` |
| `suly_corner_games` | `suly_corner_games_self()`, `suly_corner_record_self()` |
| `suly_corner_sessions` | `suly_corner_record_self()`, `suly_corner_session_clear_self()`, `suly_corner_session_get_self()`, `suly_corner_session_save_self()` |
| `suly_daily_credit_grants` | `suly_claim_daily_credits()` |
| `suly_goals` | `suly_goals_self()` |
| `suly_media_model_capability_evidence` | `suly_admin_list_media_model_capability_evidence()`, `suly_admin_save_image_generation_model()`, `suly_admin_save_media_model_capability_evidence()`, `suly_admin_save_unified_model_capability()` |
| `suly_model_order` | `suly_admin_route_order()` |
| `suly_profiles` | `suly_accept_invite()`, `suly_admin_grant_feature()`, `suly_admin_grant_subscription()`, `suly_admin_set_user_banned()`, `suly_admin_update_provider()`, `suly_am_i_admitted()`, `suly_claim_daily_credits()`, `suly_connection_requests_self()`, `suly_connections_self()`, `suly_contributions_community()`, `suly_effective_subscription_tier()`, `suly_my_display_name()`, `suly_my_feature_status()`, `suly_onboarding_save()`, `suly_onboarding_self()`, `suly_request_connection()`, `suly_upsert_my_profile()` |
| `suly_project_admins` | `suly_work_list_self()` |
| `suly_provider_key_placement_settings` | `suly_admin_set_placement_mode()` |
| `suly_user_request_limit_settings` | `suly_admin_set_default_request_limit()`, `suly_admin_set_user_request_limit()` |
| `suly_user_request_limits` | `suly_admin_set_user_request_limit()` |
| `suly_work_log` | `suly_work_list_self()` |
| `supabase_connections` | `suly_supabase_connection_status()` |
| `tavily_integration_settings` | `suly_admin_set_tavily_api_key()`, `suly_admin_tavily_status()` |
| `telegram_link_codes` | `suly_telegram_link_code_create()`, `suly_telegram_link_code_state()` |
| `telegram_links` | `suly_telegram_link_self()`, `suly_telegram_unlink_self()` |
| `user_daily_usage` | `suly_daily_quota_self()` |
| `user_vault_deposit_parties` | `suly_vault_issue_deposit_party()`, `suly_vault_list_deposit_parties_self()`, `suly_vault_list_deposits_self()`, `suly_vault_revoke_deposit_party()` |
| `user_vault_deposits` | `suly_vault_adopt_deposit()`, `suly_vault_discard_deposit()`, `suly_vault_list_deposits_self()` |
| `user_vault_entries` | `suly_key_health_lists()`, `suly_vault_adopt_deposit()`, `suly_vault_answer_permission()`, `suly_vault_delete_self()`, `suly_vault_issue_handoff()`, `suly_vault_list_grants_self()`, `suly_vault_list_permission_requests_self()`, `suly_vault_list_self()`, `suly_vault_preview_permission()`, `suly_vault_redeem()` |
| `user_vault_grants` | `suly_vault_answer_permission()`, `suly_vault_list_grants_self()`, `suly_vault_revoke_grant()` |
| `user_vault_handoffs` | `suly_vault_issue_deposit_party()`, `suly_vault_issue_handoff()`, `suly_vault_open_handoff()`, `suly_vault_preview_handoff()` |
| `user_vault_links` | `suly_vault_delete_self()`, `suly_vault_preview_link()`, `suly_vault_redeem()`, `suly_vault_revoke_link()` |
| `user_vault_permission_requests` | `suly_vault_answer_permission()`, `suly_vault_list_permission_requests_self()`, `suly_vault_preview_permission()` |

## Server-only tables

The 59 tables below have **no client-callable function**. They are reached only by the server with the
service key: edge functions, cron, or operator scripts. That is their intended path.

- `agent_job_claims`
- `agent_step_usage`
- `agent_tool_execution_checkpoints`
- `brain_attempt_logs`
- `brain_usage_daily`
- `company_prices`
- `deploy_log`
- `document_summary_parts`
- `engine_runtime_catalog`
- `github_app`
- `github_connect_states`
- `github_connections`
- `hermes_delegation_outbox`
- `mail_rule_alerts`
- `memory_rekey_archive`
- `migration_sources`
- `nova_client_errors`
- `nova_conversations`
- `nova_messages`
- `nova_owner_pin_auth`
- `nova_owner_profile_memory`
- `nova_owner_sessions`
- `nova_rate_limit_buckets`
- `nova_speech_provider_keys`
- `nova_speech_settings`
- `project_file_revisions`
- `published_sites`
- `service_key_health_settings`
- `suly_cleanup_backups`
- `suly_cleanup_runs`
- `suly_cleanup_settings`
- `suly_client_failures`
- `suly_company_memory`
- `suly_connector_failures`
- `suly_direct_loop`
- `suly_goal_checkins`
- `suly_key_allowance`
- `suly_model_score`
- `suly_order_decision`
- `suly_project_rules`
- `suly_provider_key_placement_notices`
- `suly_request_consumption`
- `suly_self_memory`
- `suly_turn_failures`
- `suly_work_state`
- `supabase_oauth_app`
- `supabase_oauth_states`
- `telegram_chats`
- `telegram_code_attempts`
- `telegram_deliveries`
- `telegram_handoff_codes`
- `telegram_link_requests`
- `telegram_updates_seen`
- `telegram_user_sessions`
- `tool_execution_logs`
- `user_task_runs`
- `user_tasks`
- `user_vault_deposit_tokens`
- `vault_reader_allowlist`

### Written but never read

This section was wrong when it was first written, on both tables, and it is corrected here rather than
quietly deleted - a note that says "nothing reads it" is the note that gets a working table dropped.

- `suly_goal_checkins` is read. `suly_goals_for`, `suly_goal_for` and `suly_goal_checkin_for` all read
  it: the streak and the check-in count come from this table. Measured 22 Dec against `pg_proc` on the
  live database, not by grep.
- `published_sites` has no migration in the tree, so nothing here writes it either. It exists in the
  database (0 rows on 22 Dec) with no file that creates it, and no file that reads it. That is a
  question about where it came from, not a table waiting for a reader.

### `user_tasks`

Closed on purpose. The app reads reminders through `suly_tasks_self()`, which returns the caller's own rows.
A grant on the table was added and reverted on 2026-12-21; it was never needed, and the direct select
failing with `42501` is the design.

## Changed on 2026-12-21

- `telegram_deliveries.message_id` dropped (migration `20261220133000`), rollback and guard test shipped.
- `user_tasks` grant and policy added, then reverted: no migration file, no ledger row.
