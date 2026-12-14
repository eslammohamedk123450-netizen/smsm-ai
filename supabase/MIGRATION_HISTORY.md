# Migration history: what the live database carries, and what the repo does not

Written 2026-12-14 02:30 EET from the live project `razvryvazmqvvqkzetuo`. Every number here was read
from the database at that moment, not remembered. Re-read it before you trust it a week from now.

## The three records, and which question each answers

| record | rows today | answers |
| --- | --- | --- |
| `supabase_migrations.schema_migrations` | 182 | has this version been applied? One row per version, one name. |
| `public.migration_sources` | 254 | which file produced that row, and what its sha256 was. One row per file. |
| `supabase/migrations/*.sql` | 254 files, 232 distinct versions | what the repo can reproduce. |
| `supabase/rollbacks/*.sql` | 18 | how to undo it. 18 files against 254 migrations: most of the history has no undo written down. |

A version in the ledger is not the same as a file in the repo, and the two disagree in both
directions. That is what this page is for.

## 1. Live in the database, no file in the repo

75 ledger versions have no file in `supabase/migrations/`. Their effects are live; the repo
cannot rebuild them, and a fresh environment built from the repo alone would be missing all of it.
They are not lost work to be recreated tonight - they are history. What matters is knowing they
exist before you conclude that a table or function appeared from nowhere.

| version | ledger name |
| --- | --- |
| `20261119231023` | suly_identity_foundation |
| `20261119232036` | profile_display_name_metadata |
| `20261119232226` | conversations_messages_foundation |
| `20261119232329` | bump_conversation_on_message |
| `20261119232400` | tighten_message_client_insert |
| `20261119232535` | assistant_reply_idempotency |
| `20261119232854` | tighten_profile_column_grants |
| `20261119233548` | durable_tasks_dag_foundation |
| `20261119233650` | tighten_task_read_permissions |
| `20261119233958` | atomic_task_planning |
| `20261119234304` | worker_lease_runtime |
| `20261119234352` | task_steps_owner_index |
| `20261119234405` | messages_owner_index |
| `20261120003441` | persisted_tool_approvals_audit |
| `20261120003603` | tool_approval_audit_immutability |
| `20261120003623` | index_tool_approval_audit_fk |
| `20261120003706` | allow_audit_account_cascade |
| `20261121155834` | hermes_skill_approvals |
| `20261121155837` | hermes_skill_package_content |
| `20261121155930` | engine_workspace_lifecycle_foundation |
| `20261121155950` | fix_opencode_apply_digest_search_path |
| `20261121160004` | hermes_sessions_memory_store |
| `20261121160050` | hermes_tool_invocation_audit |
| `20261121160113` | engine_foreign_key_indexes |
| `20261121160719` | 20261120153000_engine_run_ledger |
| `20261121160721` | 20261120170000_engine_run_reconciliation |
| `20261121160725` | 20261120173000_engine_upstream_run_identity |
| `20261121160727` | 20261120190000_reconcile_orphan_engine_runs |
| `20261121160728` | 20261120201500_projects_workspace |
| `20261121160730` | 20261120210000_engine_stop_reconciliation |
| `20261121160732` | 20261121170000_task_conversation_context |
| `20261121160734` | 20261121190000_engine_collaboration_foundation |
| `20261121160736` | 20261121200000_engine_collaboration_lifecycle |
| `20261121160739` | 20261121210000_engine_collaboration_lifecycle_final |
| `20261121160927` | enforce_engine_tenant_relationships |
| `20261121161056` | index_engine_collaboration_foreign_keys |
| `20261121161121` | index_engine_run_task_owner_fk |
| `20261122111604` | suly_agent_memory |
| `20261122111632` | credit_ledger_foundation |
| `20261122111643` | universal_engine_runtime_catalog |
| `20261122111737` | hermes_delegation_outbox_table |
| `20261122111801` | hermes_delegation_outbox |
| `20261122111820` | engine_collaboration_lifecycle_guards |
| `20261122111838` | durable_parent_child_continuation |
| `20261122111850` | opencode_post_apply_review_and_handoff_gate |
| `20261122112630` | bounded_manual_task_retry |
| `20261122112637` | project_file_history |
| `20261122112644` | monitor_missing_engine_identity |
| `20261122112656` | engine_run_events |
| `20261122112707` | engine_run_approval_metadata |
| `20261122112716` | project_files_atomic_limit |
| `20261122112734` | engine_run_runtime_identity |
| `20261122112743` | engine_run_subagent_metadata |
| `20261122134757` | suly_ai_provider_vault |
| `20261126182728` | nova_provider_keys_and_models |
| `20261126182808` | nova_vault_rpc_service_role |
| `20261126183022` | fix_nova_vault_secret_return_type |
| `20261126183035` | remove_unused_nova_private_helpers |
| `20261126184303` | owner_only_access_and_memory |
| `20261126185859` | nova_rate_limit_buckets |
| `20261126202051` | nova_global_pin_auth |
| `20261126211757` | nova_provider_key_controls |
| `20261126214103` | nova_owner_profile_memory |
| `20261126220644` | nova_fixed_egyptian_speech |
| `20261126220859` | nova_speech_secret_cleanup |
| `20261127122410` | nova_persistent_conversation_history |
| `20261127162134` | solina_single_persona |
| `20261127200717` | add_owner_scoped_client_error_logs |
| `20261127233636` | nova_account_synced_personal_items |
| `20261128090749` | fix_nova_speech_vault_secret_replacement |
| `20261129163643` | multi_provider_speech_credentials |
| `20261213230000` | memory_work_scope_gate |
| `20261213231000` | work_slice |
| `20261213232000` | work_slice_self |
| `20261213234000` | memory_arabic_stem |

## 2. Collisions: several files, one version

18 versions are claimed by more than one file. The ledger holds one name per version, so
it cannot say which of them ran - `migration_sources` is the only record that can.

| version | ledger name | files |
| --- | --- | --- |
| `013` | global_infrastructure | `013_global_infrastructure.sql`<br>`013_upsert_ai_provider_credentials.sql` |
| `049` | single_use_connector_approval + composio_vault_credential | `049_composio_vault_credential.sql`<br>`049_single_use_connector_approval.sql` |
| `050` | tavily_vault_credential + cloudinary_vault_config | `050_cloudinary_vault_config.sql`<br>`050_tavily_vault_credential.sql` |
| `20261115190000` | suly_model_profiles_and_subscription_tiers | `20261115190000_safe_queued_agent_task_cancellation.sql`<br>`20261115190000_suly_model_profiles_and_subscription_tiers.sql` |
| `20261115210000` | agent_step_usage_ledger + media_generation_provider_registry | `20261115210000_agent_step_usage_ledger.sql`<br>`20261115210000_media_generation_provider_registry.sql` |
| `20261115220000` | suly_projects_and_conversation_grouping + media_generation_job_records | `20261115220000_media_generation_job_records.sql`<br>`20261115220000_suly_projects_and_conversation_grouping.sql` |
| `20261209170000` | user_secret_vault | `20261209170000_agent_teams.sql`<br>`20261209170000_telegram_channel.sql`<br>`20261209170000_user_secret_vault.sql` |
| `20261210120000` | answer_cache + turn_failures | `20261210120000_answer_cache.sql`<br>`20261210120000_turn_failures.sql` |
| `20261213020000` | (no ledger row) | `20261213020000_account_memory.sql`<br>`20261213020000_device_bridge.sql`<br>`20261213020000_goals_and_agent_persona.sql`<br>`20261213020000_user_tasks_and_scheduling.sql` |
| `20261213030000` | (no ledger row) | `20261213030000_device_bridge_lease.sql`<br>`20261213030000_invite_link_and_reward_seam.sql` |
| `20261213040000` | virtual_company | `20261213040000_mail_send_approvals.sql`<br>`20261213040000_mail_watch_rules.sql`<br>`20261213040000_virtual_company.sql` |
| `20261213050000` | language_courses | `20261213050000_language_courses.sql`<br>`20261213050000_mail_card_chat_binding.sql` |
| `20261213060000` | skill_contributions | `20261213060000_connect_links.sql`<br>`20261213060000_skill_contributions.sql` |
| `20261213070000` | virtual_company_daybook | `20261213070000_mail_drafts.sql`<br>`20261213070000_virtual_company_daybook.sql` |
| `20261213180000` | 20261213180000_admit_probe_accounts.sql | `20261213180000_admit_probe_accounts.sql`<br>`20261213180000_telegram_session_cache.sql` |
| `20261213190000` | deploy_log | `20261213190000_deploy_log.sql`<br>`20261213190000_telegram_link_codes.sql` |
| `20261213210000` | migration_sources | `20261213210000_migration_sources.sql`<br>`20261213210000_test_conversations.sql` |
| `20261213220000` | memory_scopes | `20261213220000_memory_scopes.sql`<br>`20261213220000_request_budget_skips_test.sql` |

## 3. Ledger names that match nothing

83 ledger rows carry a name no file has. Five of them name two migrations at once because
two files were applied under one version; three carry the filename including its extension.

| version | ledger name |
| --- | --- |
| `049` | `single_use_connector_approval + composio_vault_credential` |
| `050` | `tavily_vault_credential + cloudinary_vault_config` |
| `20261115210000` | `agent_step_usage_ledger + media_generation_provider_registry` |
| `20261115220000` | `suly_projects_and_conversation_grouping + media_generation_job_records` |
| `20261119231023` | `suly_identity_foundation` |
| `20261119232036` | `profile_display_name_metadata` |
| `20261119232226` | `conversations_messages_foundation` |
| `20261119232329` | `bump_conversation_on_message` |
| `20261119232400` | `tighten_message_client_insert` |
| `20261119232535` | `assistant_reply_idempotency` |
| `20261119232854` | `tighten_profile_column_grants` |
| `20261119233548` | `durable_tasks_dag_foundation` |
| `20261119233650` | `tighten_task_read_permissions` |
| `20261119233958` | `atomic_task_planning` |
| `20261119234304` | `worker_lease_runtime` |
| `20261119234352` | `task_steps_owner_index` |
| `20261119234405` | `messages_owner_index` |
| `20261120003441` | `persisted_tool_approvals_audit` |
| `20261120003603` | `tool_approval_audit_immutability` |
| `20261120003623` | `index_tool_approval_audit_fk` |
| `20261120003706` | `allow_audit_account_cascade` |
| `20261121155834` | `hermes_skill_approvals` |
| `20261121155837` | `hermes_skill_package_content` |
| `20261121155930` | `engine_workspace_lifecycle_foundation` |
| `20261121155950` | `fix_opencode_apply_digest_search_path` |
| `20261121160004` | `hermes_sessions_memory_store` |
| `20261121160050` | `hermes_tool_invocation_audit` |
| `20261121160113` | `engine_foreign_key_indexes` |
| `20261121160719` | `20261120153000_engine_run_ledger` |
| `20261121160721` | `20261120170000_engine_run_reconciliation` |
| `20261121160725` | `20261120173000_engine_upstream_run_identity` |
| `20261121160727` | `20261120190000_reconcile_orphan_engine_runs` |
| `20261121160728` | `20261120201500_projects_workspace` |
| `20261121160730` | `20261120210000_engine_stop_reconciliation` |
| `20261121160732` | `20261121170000_task_conversation_context` |
| `20261121160734` | `20261121190000_engine_collaboration_foundation` |
| `20261121160736` | `20261121200000_engine_collaboration_lifecycle` |
| `20261121160739` | `20261121210000_engine_collaboration_lifecycle_final` |
| `20261121160927` | `enforce_engine_tenant_relationships` |
| `20261121161056` | `index_engine_collaboration_foreign_keys` |
| `20261121161121` | `index_engine_run_task_owner_fk` |
| `20261122111604` | `suly_agent_memory` |
| `20261122111632` | `credit_ledger_foundation` |
| `20261122111643` | `universal_engine_runtime_catalog` |
| `20261122111737` | `hermes_delegation_outbox_table` |
| `20261122111801` | `hermes_delegation_outbox` |
| `20261122111820` | `engine_collaboration_lifecycle_guards` |
| `20261122111838` | `durable_parent_child_continuation` |
| `20261122111850` | `opencode_post_apply_review_and_handoff_gate` |
| `20261122112630` | `bounded_manual_task_retry` |
| `20261122112637` | `project_file_history` |
| `20261122112644` | `monitor_missing_engine_identity` |
| `20261122112656` | `engine_run_events` |
| `20261122112707` | `engine_run_approval_metadata` |
| `20261122112716` | `project_files_atomic_limit` |
| `20261122112734` | `engine_run_runtime_identity` |
| `20261122112743` | `engine_run_subagent_metadata` |
| `20261122134757` | `suly_ai_provider_vault` |
| `20261126182728` | `nova_provider_keys_and_models` |
| `20261126182808` | `nova_vault_rpc_service_role` |
| `20261126183022` | `fix_nova_vault_secret_return_type` |
| `20261126183035` | `remove_unused_nova_private_helpers` |
| `20261126184303` | `owner_only_access_and_memory` |
| `20261126185859` | `nova_rate_limit_buckets` |
| `20261126202051` | `nova_global_pin_auth` |
| `20261126211757` | `nova_provider_key_controls` |
| `20261126214103` | `nova_owner_profile_memory` |
| `20261126220644` | `nova_fixed_egyptian_speech` |
| `20261126220859` | `nova_speech_secret_cleanup` |
| `20261127122410` | `nova_persistent_conversation_history` |
| `20261127162134` | `solina_single_persona` |
| `20261127200717` | `add_owner_scoped_client_error_logs` |
| `20261127233636` | `nova_account_synced_personal_items` |
| `20261128090749` | `fix_nova_speech_vault_secret_replacement` |
| `20261129163643` | `multi_provider_speech_credentials` |
| `20261210120000` | `answer_cache + turn_failures` |
| `20261213140000` | `20261213140000_github_app_connection.sql` |
| `20261213170000` | `20261213170000_invite_code_state.sql` |
| `20261213180000` | `20261213180000_admit_probe_accounts.sql` |
| `20261213230000` | `memory_work_scope_gate` |
| `20261213231000` | `work_slice` |
| `20261213232000` | `work_slice_self` |
| `20261213234000` | `memory_arabic_stem` |

## 4. Files with no ledger row

129 files have no ledger row. They are not all the same thing, so they are split by what
was checked against the live database (each file's own `create table` / `create function` names,
looked up in `pg_class` and `pg_proc`):

### live here (13)

- `010_admin_ban_audit.sql` - live here; no ledger row (1 of 1 named objects exist)
- `016_admin_provider_listing_rpc.sql` - live here; no ledger row (1 of 1 named objects exist)
- `018_admin_provider_lifecycle.sql` - live here; no ledger row (2 of 2 named objects exist)
- `021_activation_code_management.sql` - live here; no ledger row (3 of 3 named objects exist)
- `023_user_content_support_feedback_friction.sql` - live here; no ledger row (7 of 7 named objects exist)
- `030_resilient_provider_deletion.sql` - live here; no ledger row (1 of 1 named objects exist)
- `031_plan_features_and_task_usage.sql` - live here; no ledger row (1 of 1 named objects exist)
- `032_task_ratings.sql` - live here; no ledger row (1 of 1 named objects exist)
- `037_credit_gated_text_chat_no_daily_limit.sql` - live here; no ledger row (1 of 1 named objects exist)
- `041_flexible_probes_and_fixed_agents.sql` - live here; no ledger row (1 of 1 named objects exist)
- `051_supabase_private_media_storage.sql` - live here; no ledger row (1 of 1 named objects exist)
- `20261213203000_telegram_session_refresh.sql` - live here; no ledger row (telegram_user_sessions.refresh_token is present)
- `20261213213000_connector_failures.sql` - live here; no ledger row (2 of 2 named objects exist)

### partly live here (5)

- `024_cloudinary_private_resources_and_retire_r2.sql` - partly live here: 4 of 5 named objects exist; missing suly_support_touch_ticket_on_reply
- `027_model_health_probes.sql` - partly live here: 4 of 5 named objects exist; missing suly_trigger_model_health_check_daily
- `028_google_auth_profile_sync.sql` - partly live here: 1 of 2 named objects exist; missing suly_handle_new_auth_user
- `058_add_model_settings_rpc.sql` - partly live here: 1 of 2 named objects exist; missing suly_get_model_settings
- `059_secure_agent_model_settings_rpc.sql` - partly live here: 1 of 2 named objects exist; missing suly_get_model_settings

### not live here (8)

- `015_rewarded_ads.sql` - not live here: none of its 2 named objects exist
- `017_admin_hims_resources_rpc.sql` - not live here: none of its 1 named objects exist
- `019_provider_visibility_control.sql` - not live here: none of its 1 named objects exist
- `026_conversation_share_status.sql` - not live here: none of its 1 named objects exist
- `042_security_hardening.sql` - not live here: none of its 1 named objects exist
- `043_admin_change_audit.sql` - not live here: none of its 1 named objects exist
- `044_audit_sensitive_value_redaction.sql` - not live here: none of its 1 named objects exist
- `047_cloudflare_image_generation.sql` - not live here: none of its 4 named objects exist

### unverifiable from objects (14)

- `001_initial_schema.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `002_rls_policies.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `003_rpc_functions.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `005_parallel_model_limit.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `006_auto_routed_conversations.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `012_restrict_provider_catalog_privileges.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `022_restore_chat_routing_defaults.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `033_enable_ultra_subscription_tier.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `034_subscription_plan_labels_and_feature_text.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `046_brain_tier_seed_completion.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `053_brain_connector_capabilities.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `055_message_edit_update_policy.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `056_message_edit_policy_hardening.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here
- `062_reviewer_and_tool_execution_hardening.sql` - unverifiable from objects: it names no table or function of its own; its version predates this ledger, so it is recorded as not applied here

## 5. What this lane changed tonight

- Backfilled `migration_sources` to one row per file (77 rows added), each with the file's sha256 at
  this commit and a note saying what was checked. It rewrites no history: applied files keep the
  names the ledger gave them.
- Added ledger rows for the three migrations this lane applied by hand through the management API
  (`20261214011000`, `20261214020000`, `20261214030000`), with `created_by = 'deploy-lane'`. Without
  them the ledger would have said those migrations never ran while their tables were live.
- Wrote the two rollbacks the applied Supabase migrations were missing (`20261214011000`, `20261214020000`).
  All three of tonight's rollbacks were run inside a transaction and rolled back, so each one executes
  and the database was left exactly as it was (3 tables, 9 functions, the `review_line` column and the
  3 ledger rows were all still there afterwards).
- Left the other 13 live-but-unrecorded files alone: their ledger rows are a judgement call about
  the old numbered series, not this lane's work.

## 6. Rules that would have prevented this

1. A migration is applied and recorded in the same breath. Hand-applied through the management API
   counts: insert the `schema_migrations` row and the `migration_sources` row in the same statement
   batch, with `created_by` naming the lane.
2. A new migration gets a timestamp version nothing else uses. Two files under one version is the
   single worst thing to debug at 2am, because the ledger can only remember one of them.
3. Every migration ships with a file in `supabase/rollbacks/`.
4. The sha in `migration_sources` is the file's sha as committed. If a file changes after it was
   applied, that is a new migration, not an edit.
