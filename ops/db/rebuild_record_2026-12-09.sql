-- ============================================================================
-- REBUILD + REPAIR RECORD, Supabase project razvryvazmqvvqkzetuo (SULY AI AGNIT)
-- Started 2026-12-09 ~02:07 EET (schema rebuild), continued 02:50-03:05 EET (repair)
-- ============================================================================
--
-- PART 1 (below, "STAGE 1 / STAGE 2") is the rebuild done by a sibling task agent
-- in its own sandbox at /tmp/rebuild_record.sql. That file could not be read from
-- this sandbox (each task agent has a private filesystem), so this part is a
-- RECONSTRUCTION from that agent's own report and transcript (agent
-- 01M9C1AXBCNKESNB8QDMHM635Z, report sent 2026-12-09 02:45:58 EET). It is a
-- summary of effects, not the original statements. The original file is still
-- authoritative where it exists.
--
-- PART 2 (below, "appended by schema-repair agent") is written by this agent and
-- contains every statement it ran, verbatim, each with a revert line.
--
-- ---------------------------------------------------------------------------
-- PART 1 - REBUILD (sibling agent, reconstructed)
-- ---------------------------------------------------------------------------
-- Stage 1, hand-written objects (no repo migration source; types inferred from
-- the ai-router code): ai_providers (id integer identity), ai_models (id integer
-- identity, recreated in the shape the router selects), agent_memories.embedding
-- vector(1536), suly_ai_request_events, tool_execution_logs,
-- suly_service_get_provider_api_key(), RLS policies on suly_messages /
-- suly_conversations, RLS on the rest.
-- Follow-ups applied by hand:
--   alter extension vector set schema public;
--   drop table messages, conversations, model_health_logs, admin_audit_logs,
--     api_keys, credit_transactions, profiles, ai_models (all 0 rows, from 001-003);
--   alter table public.ai_providers add column last_test_status text,
--     add column last_tested_at timestamptz;
-- Stage 2, migrations applied in this order (verbatim repo files):
--   004_model_routing_and_tiers.sql
--   007_model_health_monitoring.sql
--   008_agent_memory_similarity_search.sql
--   009_suly_credit_escrow.sql
--   20261115200000_credit_overage_and_company_cost_ledger.sql
--   20261115260000_live_credit_hold_expiry_guard.sql
--   20261115270000_credit_hold_running_request_guard.sql
--   029_ai_resilience_and_model_log.sql
--   036_agent_orchestration_ledger.sql
--   038_model_test_and_agent_workspace.sql
--   045_brain_system.sql
--   048_ai_request_idempotency_and_brain_safety.sql
--   049_single_use_connector_approval.sql
--   061_agent_tool_registry_and_roles.sql
--   063_route_model_assignments.sql
--   20261116133916_ai_model_capability_evidence.sql
--   014_subscription_plans_and_system_settings.sql
--   20261115190000_suly_model_profiles_and_subscription_tiers.sql
--   20261114222418_agent_task_queue_foundation_20261115.sql
--   20261115204000_agent_worker_fencing_and_tool_checkpoints.sql
--   20261115210000_agent_step_usage_ledger.sql
--   20261115233000_allow_agent_usage_reconciliation.sql
--   20261115234500_allow_terminal_usage_reconciliation.sql
--   20261115235500_idempotent_terminal_usage_recording.sql
--   013_global_infrastructure.sql
--   025_conversation_public_sharing.sql
--   035_conversation_pins_and_archive.sql
--   20261115220000_suly_projects_and_conversation_grouping.sql
--   20261119141200_conversation_favorites.sql
--   054_message_editing.sql
--   040_shared_task_memory.sql
--   039_quick_replies_cache.sql
--   20261118190000_user_learned_skills.sql
--   011_closed_text_beta_hardening.sql
--   20261116101305_feature_activation_attempt_throttle.sql
--   049_composio_vault_credential.sql
--   050_tavily_vault_credential.sql
--   050_cloudinary_vault_config.sql
--   20261115240000_effective_subscription_entitlements.sql
-- (Later, by other agents before 02:50: 052_gmail_task_model.sql,
--  057_agent_modes_and_granular_capabilities.sql, 060_durable_task_lifecycle.sql;
--  these three are verified present by object check, not by this agent's run log.)
-- ============================================================================

-- ===== appended by schema-repair agent 2026-12-09 02:5x EET =====

-- [ok] admin_audit_logs
create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references auth.users(id) on delete cascade,
  action text not null,
  target_table text,
  target_id text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_admin_audit_logs_admin_id on public.admin_audit_logs(admin_id);
create index if not exists idx_admin_audit_logs_created_at on public.admin_audit_logs(created_at desc);
alter table public.admin_audit_logs enable row level security;
drop policy if exists "Admins can view logs" on public.admin_audit_logs;
create policy "Admins can view logs" on public.admin_audit_logs for select to authenticated using (public.suly_is_admin());
revoke all on public.admin_audit_logs from public, anon, authenticated;
grant select on public.admin_audit_logs to authenticated;
grant all on public.admin_audit_logs to service_role;
-- revert: drop table if exists public.admin_audit_logs;

-- [ok] model_health_logs
create table if not exists public.model_health_logs (
  id uuid primary key default gen_random_uuid(),
  model_id integer not null references public.ai_models(id) on delete cascade,
  provider text not null,
  model_name text not null,
  failure_type text not null,
  failure_reason text not null,
  response_time_ms integer,
  status_code integer,
  recorded_at timestamptz not null default now()
);
create index if not exists idx_model_health_logs_model_id on public.model_health_logs(model_id);
create index if not exists idx_model_health_logs_recorded_at on public.model_health_logs(recorded_at desc);
alter table public.model_health_logs enable row level security;
drop policy if exists model_health_logs_select_admin on public.model_health_logs;
create policy model_health_logs_select_admin on public.model_health_logs for select to authenticated using (public.suly_is_admin());
drop policy if exists model_health_logs_insert_service on public.model_health_logs;
create policy model_health_logs_insert_service on public.model_health_logs for insert with check (current_setting('request.jwt.claims', true)::jsonb->>'role' = 'service_role');
revoke all on public.model_health_logs from public, anon, authenticated;
grant select on public.model_health_logs to authenticated;
grant all on public.model_health_logs to service_role;
-- revert: drop table if exists public.model_health_logs;

-- [ok] suspend_model
drop function if exists public.suspend_model(uuid, text);
create function public.suspend_model(p_model_id integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if p_model_id is null then
    raise exception 'model id required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ai_models where id = p_model_id) then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;

  insert into public.ai_model_health as h (model_id, auto_restricted, restriction_reason, restricted_at, updated_at)
  values (p_model_id, true, coalesce(nullif(btrim(p_reason), ''), 'Manual suspension by admin'), now(), now())
  on conflict (model_id) do update
    set auto_restricted = true,
        restriction_reason = excluded.restriction_reason,
        restricted_at = now(),
        updated_at = now();

  insert into public.admin_audit_logs(admin_id, action, target_table, target_id, new_value, created_at)
  values (v_admin_id, 'suspend_model', 'ai_model_health', p_model_id::text,
          jsonb_build_object('reason', p_reason), now());

  return jsonb_build_object('success', true, 'model_id', p_model_id, 'status', 'suspended');
end;
$$;
revoke all on function public.suspend_model(integer, text) from public, anon, authenticated;
grant execute on function public.suspend_model(integer, text) to service_role;
-- revert: drop function if exists public.suspend_model(integer, text);

-- [ok] reactivate_model
drop function if exists public.reactivate_model(uuid);
create function public.reactivate_model(p_model_id integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if p_model_id is null then
    raise exception 'model id required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ai_models where id = p_model_id) then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;

  insert into public.ai_model_health as h (model_id, auto_restricted, restriction_reason, restricted_at, consecutive_failures, failure_window_started_at, updated_at)
  values (p_model_id, false, null, null, 0, null, now())
  on conflict (model_id) do update
    set auto_restricted = false,
        restriction_reason = null,
        restricted_at = null,
        consecutive_failures = 0,
        failure_window_started_at = null,
        updated_at = now();

  insert into public.admin_audit_logs(admin_id, action, target_table, target_id, new_value, created_at)
  values (v_admin_id, 'reactivate_model', 'ai_model_health', p_model_id::text,
          jsonb_build_object('reason', 'Manual reactivation by admin'), now());

  return jsonb_build_object('success', true, 'model_id', p_model_id, 'status', 'active');
end;
$$;
revoke all on function public.reactivate_model(integer) from public, anon, authenticated;
grant execute on function public.reactivate_model(integer) to service_role;
-- revert: drop function if exists public.reactivate_model(integer);

-- [ok] record_model_health_failure
drop function if exists public.record_model_health_failure(uuid, text, text, text, text, integer, integer);
create function public.record_model_health_failure(
  p_model_id integer,
  p_provider text,
  p_model_name text,
  p_failure_type text,
  p_failure_reason text,
  p_response_time_ms integer,
  p_status_code integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_failure_count integer;
  v_threshold integer := 3;
  v_window_minutes integer := 15;
  v_should_suspend boolean := false;
begin
  if p_model_id is null then
    raise exception 'model id required' using errcode = '22023';
  end if;

  insert into public.model_health_logs(model_id, provider, model_name, failure_type, failure_reason, response_time_ms, status_code, recorded_at)
  values (p_model_id, coalesce(nullif(btrim(p_provider), ''), 'unknown'), coalesce(nullif(btrim(p_model_name), ''), 'unknown'),
          coalesce(nullif(btrim(p_failure_type), ''), 'error'), coalesce(p_failure_reason, ''), p_response_time_ms, p_status_code, now());

  select coalesce(m.restriction_failure_threshold, 3), coalesce(m.restriction_window_minutes, 15)
    into v_threshold, v_window_minutes
  from public.ai_models m where m.id = p_model_id;

  select count(*) into v_failure_count
  from public.model_health_logs
  where model_id = p_model_id
    and recorded_at >= now() - make_interval(mins => v_window_minutes);

  if v_failure_count >= v_threshold then
    insert into public.ai_model_health as h
      (model_id, auto_restricted, restriction_reason, restricted_at, consecutive_failures, failure_window_started_at, last_failure_at, last_status, updated_at)
    values
      (p_model_id, true,
       format('Automatically restricted after %s failures within %s minutes. Latest failure [%s]: %s',
              v_failure_count, v_window_minutes, coalesce(nullif(p_failure_type,''),'error'), coalesce(left(p_failure_reason, 1000), '')),
       now(), v_failure_count, now(), now(), 'error', now())
    on conflict (model_id) do update
      set auto_restricted = true,
          restriction_reason = excluded.restriction_reason,
          restricted_at = coalesce(h.restricted_at, now()),
          consecutive_failures = greatest(h.consecutive_failures, excluded.consecutive_failures),
          last_failure_at = now(),
          last_status = 'error',
          updated_at = now();
    v_should_suspend := true;

    insert into public.admin_audit_logs(admin_id, action, target_table, target_id, new_value, created_at)
    values (auth.uid(), 'auto_suspend_model', 'ai_model_health', p_model_id::text,
            jsonb_build_object('reason', p_failure_reason, 'failure_count', v_failure_count, 'window_minutes', v_window_minutes), now());
  end if;

  return jsonb_build_object('success', true, 'failure_count', v_failure_count, 'auto_suspended', v_should_suspend, 'threshold', v_threshold);
end;
$$;
revoke all on function public.record_model_health_failure(integer, text, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.record_model_health_failure(integer, text, text, text, text, integer, integer) to service_role;
-- revert: drop function if exists public.record_model_health_failure(integer, text, text, text, text, integer, integer);

-- [ok] get_user_credits
create or replace function public.get_user_credits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_balance bigint;
begin
  if p_user_id is null then
    raise exception 'user id required' using errcode = '22023';
  end if;
  select balance into v_balance from public.suly_credit_accounts where user_id = p_user_id;
  return coalesce(v_balance, 0)::integer;
end;
$$;
revoke all on function public.get_user_credits(uuid) from public, anon, authenticated;
grant execute on function public.get_user_credits(uuid) to service_role;
-- revert: -- revert: original 003 body read from profiles.credit_balance; see /tmp/rebuild_record.sql history

-- [FAILED] add_user_credits
create or replace function public.add_user_credits(p_user_id uuid, p_amount integer, p_source text, p_reference_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'add_user_credits is retired: user credits live in the escrow ledger now. Use public.suly_admin_adjust_credits(p_user_id, p_amount, p_reason, p_request_id) instead.'
    using errcode = '0A000';
end;
$$;
revoke all on function public.add_user_credits(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.add_user_credits(uuid, integer, text, uuid) to service_role;
-- revert: -- revert: original 003 body wrote profiles.credit_balance + credit_transactions

-- [FAILED] deduct_user_credits
create or replace function public.deduct_user_credits(p_user_id uuid, p_total_tokens integer, p_cost integer, p_source text, p_reference_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'deduct_user_credits is retired: credits are reserved and settled through the escrow ledger (reserve_credits / finalize_credits). Use public.suly_admin_adjust_credits(p_user_id, p_amount, p_reason, p_request_id) for manual adjustments.'
    using errcode = '0A000';
end;
$$;
revoke all on function public.deduct_user_credits(uuid, integer, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.deduct_user_credits(uuid, integer, integer, text, uuid) to service_role;
-- revert: -- revert: original 003 body wrote profiles.credit_balance + credit_transactions

-- [ok] bump_conversation_updated_at_from_message
create or replace function public.bump_conversation_updated_at_from_message()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Updating the title to itself invokes the timestamp trigger without
  -- granting clients direct write access to updated_at.
  update public.conversations_nova_legacy
  set title = title
  where id = new.conversation_id
    and user_id = new.user_id;
  return new;
end;
$$;
-- revert: -- revert: body pointed at public.conversations (dropped in the rebuild)

-- [ok] seed_owner_admin
insert into public.suly_admins(user_id) values ('f980820b-f59d-453c-9df8-2b9afc695c74')
on conflict (user_id) do nothing;
-- revert: delete from public.suly_admins where user_id = 'f980820b-f59d-453c-9df8-2b9afc695c74';

-- [ok] add_user_credits
drop function if exists public.add_user_credits(uuid, integer, text, uuid);
create function public.add_user_credits(p_user_id uuid, p_amount integer, p_source text, p_reference_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'add_user_credits is retired: user credits live in the escrow ledger now. Use public.suly_admin_adjust_credits(p_user_id, p_amount, p_reason, p_request_id) instead.'
    using errcode = '0A000';
end;
$$;
revoke all on function public.add_user_credits(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.add_user_credits(uuid, integer, text, uuid) to service_role;
-- revert: -- revert: original 003 body wrote profiles.credit_balance + credit_transactions

-- [ok] deduct_user_credits
drop function if exists public.deduct_user_credits(uuid, integer, integer, text, uuid);
create function public.deduct_user_credits(p_user_id uuid, p_total_tokens integer, p_cost integer, p_source text, p_reference_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'deduct_user_credits is retired: credits are reserved and settled through the escrow ledger (reserve_credits / finalize_credits). Use public.suly_admin_adjust_credits(p_user_id, p_amount, p_reason, p_request_id) for manual adjustments.'
    using errcode = '0A000';
end;
$$;
revoke all on function public.deduct_user_credits(uuid, integer, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.deduct_user_credits(uuid, integer, integer, text, uuid) to service_role;
-- revert: -- revert: original 003 body wrote profiles.credit_balance + credit_transactions

-- [ok] applied migration file 20261115230000_subscription_entitlement_ledger.sql (verbatim)
-- Subscription entitlement history. Payment adapters call the service RPC only
-- after independently verifying a successful payment; no gateway is assumed here.

begin;

create table if not exists public.suly_user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id integer references public.subscription_plans(id) on delete set null,
  plan_name text not null,
  tier_key text not null check (tier_key in ('free','lite','pro','max')),
  price_amount numeric(20,8) not null default 0 check (price_amount >= 0),
  currency text not null default 'EGP',
  billing_period text not null default 'monthly',
  status text not null default 'pending' check (status in ('pending','active','expired','cancelled','replaced','refunded')),
  payment_provider text,
  payment_reference text,
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists suly_user_subscriptions_one_active_idx
  on public.suly_user_subscriptions(user_id) where status = 'active';
create unique index if not exists suly_user_subscriptions_payment_reference_idx
  on public.suly_user_subscriptions(payment_provider, payment_reference)
  where payment_provider is not null and payment_reference is not null;
create index if not exists suly_user_subscriptions_user_history_idx
  on public.suly_user_subscriptions(user_id, created_at desc);
create index if not exists suly_user_subscriptions_expiry_idx
  on public.suly_user_subscriptions(expires_at) where status = 'active' and expires_at is not null;

alter table public.suly_user_subscriptions enable row level security;
drop policy if exists suly_user_subscriptions_owner_read on public.suly_user_subscriptions;
create policy suly_user_subscriptions_owner_read on public.suly_user_subscriptions
  for select to authenticated using (user_id = auth.uid() or public.suly_is_admin());

revoke all on public.suly_user_subscriptions from public, anon, authenticated;
grant select on public.suly_user_subscriptions to authenticated;
grant all on public.suly_user_subscriptions to service_role;

create or replace function public.suly_service_activate_subscription(
  p_user_id uuid,
  p_plan_id integer,
  p_payment_provider text,
  p_payment_reference text,
  p_expires_at timestamptz default null,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_existing public.suly_user_subscriptions%rowtype;
  v_subscription_id uuid;
  v_tier text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_plan_id is null
    or length(btrim(coalesce(p_payment_provider,''))) not between 1 and 80
    or length(btrim(coalesce(p_payment_reference,''))) not between 1 and 200
    or (p_expires_at is not null and p_expires_at <= now()) then
    raise exception 'invalid subscription activation parameters' using errcode = '22023';
  end if;

  select * into v_plan from public.subscription_plans
  where id = p_plan_id and is_active = true for share;
  if not found or v_plan.tier_key not in ('lite','pro','max') then
    raise exception 'subscription plan is not available for purchase' using errcode = '22023';
  end if;
  v_tier := v_plan.tier_key;

  select * into v_existing from public.suly_user_subscriptions
  where payment_provider = p_payment_provider and payment_reference = p_payment_reference;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.plan_id <> p_plan_id then
      raise exception 'payment reference conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('success', true, 'already_activated', true,
      'subscription_id', v_existing.id, 'tier_key', v_existing.tier_key);
  end if;

  update public.suly_user_subscriptions
    set status = 'replaced', updated_at = now()
    where user_id = p_user_id and status = 'active';

  insert into public.suly_user_subscriptions(
    user_id,plan_id,plan_name,tier_key,price_amount,currency,billing_period,
    status,payment_provider,payment_reference,starts_at,expires_at,metadata
  ) values (
    p_user_id,v_plan.id,v_plan.name,v_tier,v_plan.price,v_plan.currency,v_plan.billing_period,
    'active',p_payment_provider,p_payment_reference,now(),p_expires_at,coalesce(p_metadata,'{}'::jsonb)
  ) returning id into v_subscription_id;

  update public.suly_profiles set subscription_tier = v_tier where id = p_user_id;
  if not found then raise exception 'user profile not found' using errcode = '23503'; end if;

  return jsonb_build_object('success', true, 'subscription_id', v_subscription_id, 'tier_key', v_tier);
end;
$$;

revoke all on function public.suly_service_activate_subscription(uuid,integer,text,text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.suly_service_activate_subscription(uuid,integer,text,text,timestamptz,jsonb) to service_role;

create or replace function public.suly_admin_grant_subscription(
  p_user_id uuid,
  p_plan_id integer,
  p_expires_at timestamptz,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_admin uuid := auth.uid();
  v_plan public.subscription_plans%rowtype;
  v_subscription_id uuid;
  v_tier text;
begin
  if v_admin is null or not public.suly_is_admin() then
    raise exception 'administrator privileges required' using errcode = '42501';
  end if;
  if p_user_id is null or p_plan_id is null
    or length(btrim(coalesce(p_reason,''))) not between 1 and 500
    or (p_expires_at is not null and p_expires_at <= now()) then
    raise exception 'invalid admin subscription grant' using errcode = '22023';
  end if;
  select * into v_plan from public.subscription_plans where id = p_plan_id and is_active = true;
  if not found or v_plan.tier_key not in ('free','lite','pro','max') then
    raise exception 'subscription plan is not active' using errcode = '22023';
  end if;
  v_tier := v_plan.tier_key;
  update public.suly_user_subscriptions set status = 'replaced', updated_at = now()
    where user_id = p_user_id and status = 'active';
  insert into public.suly_user_subscriptions(
    user_id,plan_id,plan_name,tier_key,price_amount,currency,billing_period,status,
    payment_provider,payment_reference,starts_at,expires_at,metadata
  ) values (
    p_user_id,v_plan.id,v_plan.name,v_tier,v_plan.price,v_plan.currency,v_plan.billing_period,'active',
    'admin',gen_random_uuid()::text,now(),p_expires_at,jsonb_build_object('reason',p_reason,'granted_by',v_admin)
  ) returning id into v_subscription_id;
  update public.suly_profiles set subscription_tier = v_tier where id = p_user_id;
  if not found then raise exception 'user profile not found' using errcode = '23503'; end if;
  insert into public.admin_audit_logs(admin_id,action,target_table,target_id,new_value,created_at)
  values (v_admin,'subscription_granted','suly_user_subscriptions',v_subscription_id::text,
    jsonb_build_object('user_id',p_user_id,'plan_id',p_plan_id,'tier_key',v_tier,'expires_at',p_expires_at,'reason',p_reason),now());
  return jsonb_build_object('success',true,'subscription_id',v_subscription_id,'tier_key',v_tier);
end;
$$;

revoke all on function public.suly_admin_grant_subscription(uuid,integer,timestamptz,text) from public, anon;
grant execute on function public.suly_admin_grant_subscription(uuid,integer,timestamptz,text) to authenticated;

commit;
-- revert: see /tmp/rebuild_record.sql header; objects are new tables/functions listed in that file

-- [ok] applied migration file 20261115210000_media_generation_provider_registry.sql (verbatim)
-- External provider-backed media model registry.
-- Provider identities and credentials reuse ai_providers/Vault; this table only
-- describes service-specific model protocols and commercial settings.

begin;

create table if not exists public.suly_media_generation_models (
  id uuid primary key default gen_random_uuid(),
  service_type text not null check (service_type in ('image','video')),
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  provider_id integer not null references public.ai_providers(id) on delete restrict,
  model_identifier text not null check (length(btrim(model_identifier)) between 1 and 200),
  protocol text not null check (protocol in ('openai_images','openai_video')),
  endpoint_url text not null check (endpoint_url ~* '^https://'),
  allowed_tiers text[] not null default array['free','lite','pro','max']::text[]
    check (allowed_tiers <@ array['free','lite','pro','max']::text[]),
  supported_qualities text[] not null default array['standard']::text[],
  capabilities_json jsonb not null default '{}'::jsonb
    check (jsonb_typeof(capabilities_json) = 'object'),
  is_default boolean not null default false,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(service_type, provider_id, model_identifier)
);

create index if not exists suly_media_generation_models_service_idx
  on public.suly_media_generation_models(service_type, is_active, is_default);

create unique index if not exists suly_media_generation_models_one_default_idx
  on public.suly_media_generation_models(service_type) where is_default = true and is_active = true;

create table if not exists public.suly_media_generation_prices (
  id uuid primary key default gen_random_uuid(),
  generation_model_id uuid not null references public.suly_media_generation_models(id) on delete cascade,
  quality text not null check (quality in ('economy','standard','high','ultra')),
  price_credits bigint not null check (price_credits > 0 and price_credits <= 1000000000),
  estimated_provider_cost_usd numeric(20,8) not null default 0 check (estimated_provider_cost_usd >= 0),
  target_margin numeric(6,5) not null default 0.30000 check (target_margin >= 0 and target_margin <= 0.95),
  credit_value_egp numeric(20,8) not null default 0 check (credit_value_egp >= 0),
  usd_to_egp numeric(20,8) not null default 0 check (usd_to_egp >= 0),
  resolution text not null default '1024x1024',
  unit_type text not null default 'image' check (unit_type in ('image','second')),
  enabled boolean not null default false,
  price_version integer not null default 1 check (price_version > 0),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(generation_model_id, quality)
);

create index if not exists suly_media_generation_prices_lookup_idx
  on public.suly_media_generation_prices(generation_model_id, quality, enabled);

alter table public.suly_media_generation_models enable row level security;
alter table public.suly_media_generation_prices enable row level security;

drop policy if exists suly_media_generation_models_public_read on public.suly_media_generation_models;
drop policy if exists suly_media_generation_models_admin_read on public.suly_media_generation_models;
create policy suly_media_generation_models_admin_read on public.suly_media_generation_models
  for select to authenticated using (public.suly_is_admin());
drop policy if exists suly_media_generation_models_admin_write on public.suly_media_generation_models;
create policy suly_media_generation_models_admin_write on public.suly_media_generation_models
  for all to authenticated using (public.suly_is_admin()) with check (public.suly_is_admin());

drop policy if exists suly_media_generation_prices_public_read on public.suly_media_generation_prices;
drop policy if exists suly_media_generation_prices_admin_read on public.suly_media_generation_prices;
create policy suly_media_generation_prices_admin_read on public.suly_media_generation_prices
  for select to authenticated using (public.suly_is_admin());
drop policy if exists suly_media_generation_prices_admin_write on public.suly_media_generation_prices;
create policy suly_media_generation_prices_admin_write on public.suly_media_generation_prices
  for all to authenticated using (public.suly_is_admin()) with check (public.suly_is_admin());

revoke all on public.suly_media_generation_models, public.suly_media_generation_prices from anon;
grant select on public.suly_media_generation_models, public.suly_media_generation_prices to authenticated;
grant insert, update, delete on public.suly_media_generation_models, public.suly_media_generation_prices to authenticated;
grant all on public.suly_media_generation_models, public.suly_media_generation_prices to service_role;

alter table public.suly_company_cost_ledger
  add column if not exists generation_model_id uuid
  references public.suly_media_generation_models(id) on delete set null;

create index if not exists suly_company_cost_ledger_generation_model_idx
  on public.suly_company_cost_ledger(generation_model_id, created_at desc);

-- Expose only customer-safe model names and selling/reservation prices. Provider
-- endpoints, identifiers, FX rates, provider cost and margin stay admin-only.
create or replace function public.suly_list_public_image_models()
returns table (
  id uuid,
  display_name text,
  supported_qualities text[],
  is_default boolean,
  prices jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_tier text;
  v_tier_rank integer;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select coalesce(subscription_tier, 'free') into v_tier
  from public.suly_profiles where id = v_user_id;
  v_tier_rank := coalesce(array_position(array['free','lite','pro','max']::text[], v_tier), 1);

  return query
  select model.id, model.display_name, model.supported_qualities, model.is_default,
    coalesce(jsonb_agg(jsonb_build_object(
      'quality', price.quality, 'price_credits', price.price_credits, 'resolution', price.resolution
    ) order by price.quality) filter (where price.id is not null), '[]'::jsonb) as prices
  from public.suly_media_generation_models model
  left join public.suly_media_generation_prices price
    on price.generation_model_id = model.id and price.enabled = true
  where model.service_type = 'image' and model.is_active = true
    and (public.suly_is_admin() or exists (
      select 1 from unnest(model.allowed_tiers) as allowed_tier
      where array_position(array['free','lite','pro','max']::text[], allowed_tier) <= v_tier_rank
    ))
  group by model.id, model.display_name, model.supported_qualities, model.is_default
  having count(price.id) > 0
  order by model.is_default desc, model.display_name;
end;
$$;

revoke all on function public.suly_list_public_image_models() from public, anon;
grant execute on function public.suly_list_public_image_models() to authenticated;

commit;
-- revert: see /tmp/rebuild_record.sql header; objects are new tables/functions listed in that file

-- [ok] applied migration file 20261115220000_media_generation_job_records.sql (verbatim)
-- Durable media job records for studio/library progress and recovery.
-- Generation work remains provider-driven; this table records the lifecycle and
-- lets the client close/reopen without losing the request status.

begin;

create table if not exists public.suly_media_generation_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  service_type text not null check (service_type in ('image','video')),
  generation_model_id uuid references public.suly_media_generation_models(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  prompt text not null check (length(prompt) between 1 and 10000),
  quality text not null default 'standard',
  duration_seconds integer check (duration_seconds is null or duration_seconds between 1 and 3600),
  estimated_credits bigint not null default 0 check (estimated_credits >= 0),
  reserved_credits bigint not null default 0 check (reserved_credits >= 0),
  charged_credits bigint not null default 0 check (charged_credits >= 0),
  provider_cost_usd numeric(20,8) check (provider_cost_usd is null or provider_cost_usd >= 0),
  provider_cost_status text check (provider_cost_status is null or provider_cost_status in ('estimated','confirmed','reconciled')),
  provider_request_id text,
  output_asset_id uuid references public.global_media_assets(id) on delete set null,
  error_code text,
  error_message text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists suly_media_generation_jobs_user_status_idx
  on public.suly_media_generation_jobs(user_id, status, created_at desc);
create index if not exists suly_media_generation_jobs_queue_idx
  on public.suly_media_generation_jobs(status, created_at)
  where status in ('queued','running');
create index if not exists suly_media_generation_jobs_model_idx
  on public.suly_media_generation_jobs(generation_model_id, created_at desc);

alter table public.suly_media_generation_jobs enable row level security;
drop policy if exists suly_media_generation_jobs_owner_read on public.suly_media_generation_jobs;
drop policy if exists suly_media_generation_jobs_admin_read on public.suly_media_generation_jobs;
create policy suly_media_generation_jobs_admin_read on public.suly_media_generation_jobs
  for select to authenticated using (public.suly_is_admin());

revoke all on public.suly_media_generation_jobs from public, anon, authenticated;
grant select on public.suly_media_generation_jobs to authenticated;
grant all on public.suly_media_generation_jobs to service_role;

create or replace function public.suly_list_my_media_generation_jobs()
returns table (
  id uuid,
  service_type text,
  status text,
  prompt text,
  quality text,
  estimated_credits bigint,
  charged_credits bigint,
  output_asset_id uuid,
  created_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  error_message text
)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select job.id, job.service_type, job.status, job.prompt, job.quality,
    job.estimated_credits, job.charged_credits, job.output_asset_id,
    job.created_at, job.started_at, job.completed_at, job.error_message
  from public.suly_media_generation_jobs job
  where auth.uid() is not null and job.user_id = auth.uid()
    and job.status in ('queued','running')
  order by job.created_at desc
  limit 100;
$$;

revoke all on function public.suly_list_my_media_generation_jobs() from public, anon;
grant execute on function public.suly_list_my_media_generation_jobs() to authenticated;

create or replace function public.suly_get_my_media_generation_job(p_job_id uuid)
returns table (
  status text,
  output_asset_id uuid,
  charged_credits bigint,
  error_message text,
  metadata jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select job.status, job.output_asset_id, job.charged_credits,
    case
      when job.status = 'failed' and job.error_code = 'worker_interrupted'
        then 'انقطع تنفيذ المهمة. تم تحرير الرصيد المحجوز.'
      when job.status in ('failed','cancelled')
        then 'تعذر إكمال توليد الصورة. لم يتم كشف تفاصيل المزود الداخلية.'
      else null
    end as error_message,
    case
      when job.metadata ? 'billing_status'
        then jsonb_build_object('billing_status', job.metadata ->> 'billing_status')
      else '{}'::jsonb
    end as metadata
  from public.suly_media_generation_jobs job
  where auth.uid() is not null and job.user_id = auth.uid() and job.id = p_job_id
  limit 1;
$$;

revoke all on function public.suly_get_my_media_generation_job(uuid) from public, anon;
grant execute on function public.suly_get_my_media_generation_job(uuid) to authenticated;

create or replace function public.suly_service_recover_stale_media_jobs()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.suly_media_generation_jobs%rowtype;
  v_asset public.global_media_assets%rowtype;
  v_recovered integer := 0;
  v_credits bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  for v_job in
    select * from public.suly_media_generation_jobs
    where status = 'running'
      and coalesce(updated_at, started_at, created_at) < now() - interval '10 minutes'
    order by created_at
    limit 50
    for update skip locked
  loop
    select * into v_asset
    from public.global_media_assets
    where user_id = v_job.user_id
      and metadata ->> 'request_id' = v_job.id::text
    order by created_at desc
    limit 1;

    if found then
      v_credits := coalesce(nullif(v_asset.metadata ->> 'charged_credits','')::bigint, v_job.charged_credits, 0);
      update public.suly_media_generation_jobs
      set status = 'completed', output_asset_id = v_asset.id,
          charged_credits = greatest(v_credits,0), completed_at = coalesce(completed_at, now()),
          updated_at = now(),
          metadata = metadata || jsonb_build_object('recovered_after_worker_interruption', true)
      where id = v_job.id;
    else
      perform public.finalize_credits(v_job.user_id, v_job.id, 0, 0, 0, null, 'media_generation_recovery');
      update public.suly_media_generation_jobs
      set status = 'failed', error_code = 'worker_interrupted',
          error_message = 'انقطع تنفيذ المهمة قبل حفظ النتيجة. تم تحرير الرصيد المحجوز.',
          completed_at = now(), updated_at = now()
      where id = v_job.id;
    end if;
    v_recovered := v_recovered + 1;
  end loop;

  return v_recovered;
end;
$$;

revoke all on function public.suly_service_recover_stale_media_jobs() from public, anon, authenticated;
grant execute on function public.suly_service_recover_stale_media_jobs() to service_role;

commit;
-- revert: see /tmp/rebuild_record.sql header; objects are new tables/functions listed in that file

-- [ok] applied migration file 20261115240000_effective_subscription_entitlements.sql (verbatim)
-- Effective subscription entitlement resolution. Active subscription records
-- take precedence; expired/replaced subscriptions fall back to Free. Legacy
-- profiles without subscription history retain their current tier.

begin;

create or replace function public.suly_effective_subscription_tier(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_tier text;
  v_has_history boolean;
begin
  if p_user_id is null then
    raise exception 'user id required' using errcode = '22023';
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
    and auth.uid() is distinct from p_user_id
    and not public.suly_is_admin() then
    raise exception 'not authorized to read subscription entitlement' using errcode = '42501';
  end if;

  select tier_key into v_tier
  from public.suly_user_subscriptions
  where user_id = p_user_id and status = 'active'
    and (expires_at is null or expires_at > now())
  order by starts_at desc, created_at desc
  limit 1;
  if found then return v_tier; end if;

  select exists(select 1 from public.suly_user_subscriptions where user_id = p_user_id)
    into v_has_history;
  if v_has_history then return 'free'; end if;

  select subscription_tier into v_tier
  from public.suly_profiles where id = p_user_id;
  if v_tier in ('free','lite','pro','max') then return v_tier; end if;
  return 'free';
end;
$$;

revoke all on function public.suly_effective_subscription_tier(uuid) from public, anon;
grant execute on function public.suly_effective_subscription_tier(uuid) to authenticated, service_role;

create or replace function public.suly_list_public_image_models()
returns table (
  id uuid,
  display_name text,
  supported_qualities text[],
  is_default boolean,
  prices jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_tier text;
  v_tier_rank integer;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  v_tier := public.suly_effective_subscription_tier(v_user_id);
  v_tier_rank := coalesce(array_position(array['free','lite','pro','max']::text[], v_tier), 1);

  return query
  select model.id, model.display_name, model.supported_qualities, model.is_default,
    coalesce(jsonb_agg(jsonb_build_object(
      'quality', price.quality, 'price_credits', price.price_credits, 'resolution', price.resolution
    ) order by price.quality) filter (where price.id is not null), '[]'::jsonb) as prices
  from public.suly_media_generation_models model
  left join public.suly_media_generation_prices price
    on price.generation_model_id = model.id and price.enabled = true
  where model.service_type = 'image' and model.is_active = true
    and (public.suly_is_admin() or exists (
      select 1 from unnest(model.allowed_tiers) as allowed_tier
      where array_position(array['free','lite','pro','max']::text[], allowed_tier) <= v_tier_rank
    ))
  group by model.id, model.display_name, model.supported_qualities, model.is_default
  having count(price.id) > 0
  order by model.is_default desc, model.display_name;
end;
$$;

revoke all on function public.suly_list_public_image_models() from public, anon;
grant execute on function public.suly_list_public_image_models() to authenticated;

commit;
-- revert: see /tmp/rebuild_record.sql header; objects are new tables/functions listed in that file

-- [FAILED] create_pg_net
create extension if not exists pg_net with schema net;
-- revert: drop extension if exists pg_net;

-- [ok] create_schema_net
create schema if not exists net;
-- revert: drop schema if exists net cascade;

-- [FAILED] create_pg_net
create extension if not exists pg_net with schema net;
-- revert: drop extension if exists pg_net;

-- [FAILED] create_pg_net_plain
create extension if not exists pg_net;
-- revert: drop extension if exists pg_net;

-- [ok] drop_empty_schema_net
drop schema if exists net;
-- revert: -- nothing to revert: the schema was empty and created by this agent

-- [ok] create_pg_net
create extension if not exists pg_net;
-- revert: drop extension if exists pg_net;

-- [ok] scheduler_vault_secret
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'suly_agent_task_scheduler_token') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'suly_agent_task_scheduler_token',
      'Private bearer token used only by the SULY Agent task scheduler'
    );
  end if;
end;
$$;
-- revert: delete from vault.secrets where name='suly_agent_task_scheduler_token';

-- [ok] scheduler_function
create or replace function public.suly_dispatch_agent_task_scheduler()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, vault, net
as $$
declare
  v_token text;
  v_request_id bigint;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'suly_agent_task_scheduler_token'
  limit 1;

  if v_token is null or length(v_token) < 32 then
    return null;
  end if;

  select net.http_post(
    url := 'https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/agent-task-scheduler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-suly-scheduler-token', v_token
    ),
    body := jsonb_build_object('source', 'pg_cron'),
    timeout_milliseconds := 5000
  ) into v_request_id;

  return v_request_id;
end;
$$;
revoke all on function public.suly_dispatch_agent_task_scheduler() from public, anon, authenticated, service_role;
-- revert: drop function if exists public.suly_dispatch_agent_task_scheduler();

-- [ok] scheduler_cron_job
do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job
    where jobname in ('suly-agent-task-scheduler', 'suly-agent-task-scheduler-every-minute')
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'suly-agent-task-scheduler-every-minute',
    '* * * * *',
    'select public.suly_dispatch_agent_task_scheduler();'
  );
end;
$$;
-- revert: select cron.unschedule('suly-agent-task-scheduler-every-minute');

-- [ok] applied migration file 20261115030000_agent_task_scheduler_token_guard.sql (verbatim)
-- Authenticate the scheduled queue dispatcher without exposing a service-role key.
-- The scheduler token itself is stored separately in Supabase Vault, never in Git.
create or replace function public.verify_agent_task_scheduler_token(p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_expected text;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 512 then
    return false;
  end if;

  select decrypted_secret
    into v_expected
    from vault.decrypted_secrets
   where name = 'suly_agent_task_scheduler_token'
   limit 1;

  return v_expected is not null and p_token = v_expected;
end;
$$;

revoke all on function public.verify_agent_task_scheduler_token(text) from public, anon, authenticated;
grant execute on function public.verify_agent_task_scheduler_token(text) to service_role;
-- revert: drop function if exists public.verify_agent_task_scheduler_token(text);

-- [FAILED] applied migration file 20261115203000_agent_task_exact_usage_settlement.sql (verbatim)
-- Settle Brain wallet credits and token reservations from provider-reported usage only.
-- Unknown provider attempts keep the hold pending; late usage reconciliation retries settlement.

create or replace function public.finalize_agent_task_step_usage(
  p_job_id uuid,
  p_task_id uuid,
  p_user_id uuid,
  p_status text default 'completed'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_usage_rows integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_actual_cost bigint;
  v_minimum bigint;
  v_input_rate bigint;
  v_output_rate bigint;
  v_hold_exists boolean := false;
  v_finalized jsonb;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid_final_status' using errcode = '22023';
  end if;

  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if v_job.status not in ('completed', 'failed', 'cancelled') then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;
  if v_job.status <> p_status then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'terminal_status_mismatch');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    count(*)::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_usage_rows, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object(
      'finalized', false,
      'status', 'billing_pending',
      'reason', 'provider_usage_unavailable',
      'unknown_usage_records', v_unknown_count
    );
  end if;

  select exists (
    select 1 from public.suly_credit_holds
     where task_id = p_task_id and user_id = p_user_id and status in ('held', 'settled')
  ) into v_hold_exists;
  if not v_hold_exists then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_hold_not_found');
  end if;

  select
    greatest(0, coalesce(minimum_request_credits, 0)),
    greatest(0, coalesce(input_credits_per_1k_tokens, 0)),
    greatest(0, coalesce(output_credits_per_1k_tokens, 0))
  into v_minimum, v_input_rate, v_output_rate
  from public.suly_credit_pricing
  where id = 1;
  if not found then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_pricing_unavailable');
  end if;

  -- Price the aggregate once, avoiding a minimum charge or rounding penalty per provider attempt.
  v_actual_cost := case
    when v_usage_rows = 0 or v_input_tokens + v_output_tokens = 0 then 0
    else greatest(
      v_minimum,
      ceil((v_input_tokens::numeric * v_input_rate + v_output_tokens::numeric * v_output_rate) / 1000)::bigint
    )
  end;

  if v_input_tokens > 2147483647 or v_output_tokens > 2147483647 or v_actual_cost > 1000000000 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_finalized := public.finalize_credits(
    p_user_id,
    p_task_id,
    v_actual_cost,
    v_input_tokens::integer,
    v_output_tokens::integer,
    null,
    'agent_step_usage'
  );

  return jsonb_build_object(
    'finalized', coalesce((v_finalized->>'success')::boolean, false),
    'status', p_status,
    'usage', jsonb_build_object(
      'input_tokens', v_input_tokens,
      'output_tokens', v_output_tokens,
      'actual_cost', v_actual_cost
    ),
    'settlement', v_finalized
  );
end;
$function$;

create or replace function public.finalize_agent_task_usage(
  p_job_id uuid,
  p_task_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_wallet jsonb;
  v_brain jsonb;
begin
  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if v_job.status not in ('completed', 'failed', 'cancelled') then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'provider_usage_unavailable', 'unknown_usage_records', v_unknown_count);
  end if;
  if v_input_tokens + v_output_tokens > 2147483647 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_wallet := public.finalize_agent_task_step_usage(p_job_id, p_task_id, p_user_id, v_job.status);
  if coalesce((v_wallet->>'finalized')::boolean, false) is not true then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', coalesce(v_wallet->>'reason', 'wallet_settlement_pending'), 'wallet', v_wallet);
  end if;

  v_brain := public.brain_finalize_usage(
    p_task_id,
    (v_input_tokens + v_output_tokens)::integer,
    v_job.status
  );

  return jsonb_build_object(
    'finalized', true,
    'status', v_job.status,
    'usage', jsonb_build_object('input_tokens', v_input_tokens, 'output_tokens', v_output_tokens),
    'wallet', v_wallet,
    'brain', v_brain
  );
end;
$function$;

revoke all on function public.finalize_agent_task_step_usage(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.finalize_agent_task_usage(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.finalize_agent_task_step_usage(uuid, uuid, uuid, text) to service_role;
grant execute on function public.finalize_agent_task_usage(uuid, uuid, uuid) to service_role;

create or replace function public.auto_finalize_agent_task_usage_from_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.job_type = 'brain_task'
    and new.task_id is not null
    and new.status in ('completed', 'failed', 'cancelled')
    and old.status is distinct from new.status then
    perform public.finalize_agent_task_usage(new.id, new.task_id, new.user_id);
  end if;
  return new;
end;
$function$;

create or replace function public.auto_finalize_agent_task_usage_from_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
begin
  if new.usage_status not in ('partial', 'completed') then
    return new;
  end if;

  select status into v_status
    from public.agent_task_jobs
   where id = new.job_id and task_id = new.task_id and user_id = new.user_id;

  if v_status in ('completed', 'failed', 'cancelled') then
    perform public.finalize_agent_task_usage(new.job_id, new.task_id, new.user_id);
  end if;
  return new;
end;
$function$;

revoke all on function public.auto_finalize_agent_task_usage_from_job() from public, anon, authenticated;
revoke all on function public.auto_finalize_agent_task_usage_from_usage() from public, anon, authenticated;

drop trigger if exists agent_task_jobs_auto_finalize_usage on public.agent_task_jobs;
create trigger agent_task_jobs_auto_finalize_usage
after update of status on public.agent_task_jobs
for each row execute function public.auto_finalize_agent_task_usage_from_job();

drop trigger if exists agent_step_usage_auto_finalize on public.agent_step_usage;
create trigger agent_step_usage_auto_finalize
after insert or update of usage_status, input_tokens, output_tokens, actual_cost on public.agent_step_usage
for each row execute function public.auto_finalize_agent_task_usage_from_usage();


-- Nested calls from the owner-checked queued-cancellation RPC can settle a hold.
-- Direct authenticated execution remains revoked; only trusted definer paths can reach this.
CREATE OR REPLACE FUNCTION public.finalize_credits(p_user_id uuid, p_task_id uuid, p_actual_cost bigint, p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0, p_model_id integer DEFAULT NULL::integer, p_source text DEFAULT 'ai_request'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_account public.suly_credit_accounts%rowtype;
  v_hold public.suly_credit_holds%rowtype;
  v_charge bigint;
  v_extra bigint;
  v_release bigint;
  v_balance bigint;
  v_reserved bigint;
  v_negative_limit bigint := 5000;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_task_id is null or p_actual_cost is null or p_actual_cost < 0
    or p_actual_cost > 1000000000 or coalesce(p_input_tokens, 0) < 0 or coalesce(p_output_tokens, 0) < 0 then
    raise exception 'invalid finalization parameters' using errcode = '22023';
  end if;

  select * into v_account from public.suly_credit_accounts where user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'account_not_found');
  end if;
  select * into v_hold from public.suly_credit_holds where task_id = p_task_id and user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'hold_not_found');
  end if;
  if v_hold.status in ('settled', 'expired') then
    return jsonb_build_object('success', true, 'already_finalized', true,
      'charged', coalesce(v_hold.charged_amount, 0), 'actual_cost', coalesce(v_hold.actual_cost, 0),
      'balance', v_account.balance, 'reserved_balance', v_account.reserved_balance);
  end if;
  if v_account.reserved_balance < v_hold.reserved_amount then
    raise exception 'reserved balance invariant violated' using errcode = '23514';
  end if;

  select coalesce(negative_balance_limit, 5000) into v_negative_limit
  from public.suly_credit_pricing where id = 1;

  -- The provider has already performed the work. Never cap settlement at the
  -- remaining wallet balance: record the full charge and carry the overage as debt.
  v_charge := p_actual_cost;
  v_extra := greatest(v_charge - v_hold.reserved_amount, 0);
  v_release := greatest(v_hold.reserved_amount - v_charge, 0);

  update public.suly_credit_accounts
    set balance = balance - v_extra + v_release,
        reserved_balance = reserved_balance - v_hold.reserved_amount,
        updated_at = now()
    where user_id = p_user_id
    returning balance, reserved_balance into v_balance, v_reserved;

  update public.suly_credit_holds
    set status = 'settled', actual_cost = p_actual_cost, charged_amount = v_charge,
        input_tokens = coalesce(p_input_tokens, 0), output_tokens = coalesce(p_output_tokens, 0),
        model_id = p_model_id, settled_at = now()
    where task_id = p_task_id;

  insert into public.suly_credit_transactions(
    user_id, hold_id, event_type, amount, balance_delta, reserved_delta,
    balance_after, reserved_after, actual_cost, input_tokens, output_tokens,
    model_id, source, reason
  ) values (
    p_user_id, p_task_id, 'settle', v_charge, v_release - v_extra, -v_hold.reserved_amount,
    v_balance, v_reserved, p_actual_cost, coalesce(p_input_tokens, 0),
    coalesce(p_output_tokens, 0), p_model_id, coalesce(nullif(p_source, ''), 'ai_request'),
    case when v_balance < -v_negative_limit
      then 'Actual provider cost exceeded reservation and crossed the configured negative-balance alert threshold'
      when v_extra > 0 then 'Actual cost exceeded the reserved amount; overage carried as negative balance'
      else null end
  );

  return jsonb_build_object('success', true, 'charged', v_charge,
    'actual_cost', p_actual_cost, 'balance', v_balance, 'reserved_balance', v_reserved,
    'overage', v_extra, 'negative_limit', v_negative_limit,
    'negative_limit_exceeded', v_balance < -v_negative_limit);
end;
$function$

revoke all on function public.finalize_credits(uuid, uuid, bigint, integer, integer, integer, text) from public, anon, authenticated;
grant execute on function public.finalize_credits(uuid, uuid, bigint, integer, integer, integer, text) to service_role;
-- revert: drop the functions that file creates (see its create statements)

-- [ok] applied migration file 20261115224500_agent_terminal_usage_settlement.sql (verbatim)
-- Complete terminal settlement for Agent wallet holds and Brain token reservations.
-- A queued cancellation has performed no provider work, so both reservations are released.
-- Terminal jobs are swept idempotently; unknown provider usage remains held for reconciliation.

create or replace function public.cancel_agent_task_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_job public.agent_task_jobs%rowtype;
  v_usage_exists boolean := false;
  v_hold_exists boolean := false;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id
     and user_id = v_user_id
   for update;

  if not found then
    return jsonb_build_object('success', false, 'reason', 'not_found');
  end if;

  if v_job.status = 'queued' then
    update public.agent_task_jobs
       set status = 'cancelled',
           locked_by = null,
           lease_until = null,
           error_code = 'user_cancelled',
           error_message = 'The user cancelled this task before a worker claimed it.',
           completed_at = now(),
           updated_at = now()
     where id = p_job_id and user_id = v_user_id and status = 'queued';

    if v_job.task_id is not null then
      update public.brain_task_contexts
         set status = 'cancelled', updated_at = now()
       where task_id = v_job.task_id and user_id = v_user_id
         and status in ('queued', 'running');

      update public.brain_task_steps
         set status = 'cancelled'
       where task_id = v_job.task_id and status in ('pending', 'running')
         and exists (
           select 1 from public.brain_task_contexts c
            where c.task_id = v_job.task_id and c.user_id = v_user_id
         );

      select exists (
        select 1 from public.brain_usage_events
         where task_id = v_job.task_id and user_id = v_user_id
           and status = 'reserved'
      ) into v_usage_exists;

      if v_usage_exists then
        perform public.brain_finalize_usage(v_job.task_id, 0, 'cancelled');
      end if;

      select exists (
        select 1 from public.suly_credit_holds
         where task_id = v_job.task_id and user_id = v_user_id
           and status = 'held'
      ) into v_hold_exists;

      if v_hold_exists then
        perform public.finalize_credits(
          v_user_id,
          v_job.task_id,
          0,
          0,
          0,
          null,
          'agent_task_cancelled_before_start'
        );
      end if;
    end if;

    return jsonb_build_object('success', true, 'status', 'cancelled', 'cancel_requested', false);
  end if;

  if v_job.status = 'running' then
    if v_job.cancel_requested_at is not null then
      return jsonb_build_object('success', true, 'status', 'running', 'cancel_requested', true, 'already_requested', true);
    end if;

    update public.agent_task_jobs
       set cancel_requested_at = now(),
           cancel_requested_by = v_user_id,
           updated_at = now()
     where id = p_job_id and user_id = v_user_id and status = 'running'
       and cancel_requested_at is null;

    return jsonb_build_object('success', true, 'status', 'running', 'cancel_requested', true);
  end if;

  return jsonb_build_object(
    'success', false,
    'status', v_job.status,
    'reason', 'already_terminal'
  );
end;
$function$;

create or replace function public.settle_terminal_agent_task_usage_batch(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job record;
  v_result jsonb;
  v_usage jsonb;
  v_settled integer := 0;
  v_pending integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;

  for v_job in
    select j.id, j.task_id, j.user_id, j.status
      from public.agent_task_jobs j
     where j.task_id is not null
       and j.status in ('completed', 'failed', 'cancelled')
       and (
         exists (
           select 1 from public.suly_credit_holds h
            where h.task_id = j.task_id and h.user_id = j.user_id
              and h.status in ('held', 'settled')
         )
         or exists (
           select 1 from public.brain_usage_events b
            where b.task_id = j.task_id and b.user_id = j.user_id
              and b.status = 'reserved'
         )
       )
     order by j.updated_at asc
     for update of j skip locked
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  loop
    v_result := public.finalize_agent_task_step_usage(
      v_job.id,
      v_job.task_id,
      v_job.user_id,
      v_job.status
    );

    if coalesce((v_result->>'finalized')::boolean, false) then
      v_usage := coalesce(v_result->'usage', '{}'::jsonb);
      perform public.brain_finalize_usage(
        v_job.task_id,
        coalesce((v_usage->>'input_tokens')::integer, 0)
          + coalesce((v_usage->>'output_tokens')::integer, 0),
        v_job.status
      );
      v_settled := v_settled + 1;
    else
      v_pending := v_pending + 1;
    end if;
  end loop;

  return jsonb_build_object('settled', v_settled, 'pending', v_pending);
end;
$function$;

revoke all on function public.cancel_agent_task_job(uuid) from public, anon, service_role;
grant execute on function public.cancel_agent_task_job(uuid) to authenticated;
revoke all on function public.settle_terminal_agent_task_usage_batch(integer) from public, anon, authenticated;
grant execute on function public.settle_terminal_agent_task_usage_batch(integer) to service_role;
-- revert: drop the functions that file creates (see its create statements)

-- [ok] applied migration file 20261115235000_agent_terminal_settlement_sweep_atomic.sql (verbatim)
-- Reconcile terminal Agent jobs through the canonical atomic wallet + Brain settlement wrapper.
create or replace function public.settle_terminal_agent_task_usage_batch(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job record;
  v_result jsonb;
  v_settled integer := 0;
  v_pending integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;

  for v_job in
    select j.id, j.task_id, j.user_id
      from public.agent_task_jobs j
     where j.task_id is not null
       and j.status in ('completed', 'failed', 'cancelled')
       and (
         exists (
           select 1 from public.suly_credit_holds h
            where h.task_id = j.task_id and h.user_id = j.user_id
              and h.status in ('held', 'settled')
         )
         or exists (
           select 1 from public.brain_usage_events b
            where b.task_id = j.task_id and b.user_id = j.user_id
              and b.status = 'reserved'
         )
       )
     order by j.updated_at asc
     for update of j skip locked
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  loop
    v_result := public.finalize_agent_task_usage(v_job.id, v_job.task_id, v_job.user_id);
    if coalesce((v_result->>'finalized')::boolean, false) then
      v_settled := v_settled + 1;
    else
      v_pending := v_pending + 1;
    end if;
  end loop;

  return jsonb_build_object('settled', v_settled, 'pending', v_pending);
end;
$function$;

revoke all on function public.settle_terminal_agent_task_usage_batch(integer) from public, anon, authenticated;
grant execute on function public.settle_terminal_agent_task_usage_batch(integer) to service_role;
-- revert: drop the functions that file creates (see its create statements)

-- [ok] applied migration file 20261115203000_agent_task_exact_usage_settlement.sql WITH ONE FIX
-- FIX: repo file line 331 was `$function$` with no terminating semicolon (syntax error 42601 at `revoke`); applied as `$function$;`
-- Settle Brain wallet credits and token reservations from provider-reported usage only.
-- Unknown provider attempts keep the hold pending; late usage reconciliation retries settlement.

create or replace function public.finalize_agent_task_step_usage(
  p_job_id uuid,
  p_task_id uuid,
  p_user_id uuid,
  p_status text default 'completed'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_usage_rows integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_actual_cost bigint;
  v_minimum bigint;
  v_input_rate bigint;
  v_output_rate bigint;
  v_hold_exists boolean := false;
  v_finalized jsonb;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid_final_status' using errcode = '22023';
  end if;

  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if v_job.status not in ('completed', 'failed', 'cancelled') then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;
  if v_job.status <> p_status then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'terminal_status_mismatch');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    count(*)::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_usage_rows, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object(
      'finalized', false,
      'status', 'billing_pending',
      'reason', 'provider_usage_unavailable',
      'unknown_usage_records', v_unknown_count
    );
  end if;

  select exists (
    select 1 from public.suly_credit_holds
     where task_id = p_task_id and user_id = p_user_id and status in ('held', 'settled')
  ) into v_hold_exists;
  if not v_hold_exists then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_hold_not_found');
  end if;

  select
    greatest(0, coalesce(minimum_request_credits, 0)),
    greatest(0, coalesce(input_credits_per_1k_tokens, 0)),
    greatest(0, coalesce(output_credits_per_1k_tokens, 0))
  into v_minimum, v_input_rate, v_output_rate
  from public.suly_credit_pricing
  where id = 1;
  if not found then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_pricing_unavailable');
  end if;

  -- Price the aggregate once, avoiding a minimum charge or rounding penalty per provider attempt.
  v_actual_cost := case
    when v_usage_rows = 0 or v_input_tokens + v_output_tokens = 0 then 0
    else greatest(
      v_minimum,
      ceil((v_input_tokens::numeric * v_input_rate + v_output_tokens::numeric * v_output_rate) / 1000)::bigint
    )
  end;

  if v_input_tokens > 2147483647 or v_output_tokens > 2147483647 or v_actual_cost > 1000000000 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_finalized := public.finalize_credits(
    p_user_id,
    p_task_id,
    v_actual_cost,
    v_input_tokens::integer,
    v_output_tokens::integer,
    null,
    'agent_step_usage'
  );

  return jsonb_build_object(
    'finalized', coalesce((v_finalized->>'success')::boolean, false),
    'status', p_status,
    'usage', jsonb_build_object(
      'input_tokens', v_input_tokens,
      'output_tokens', v_output_tokens,
      'actual_cost', v_actual_cost
    ),
    'settlement', v_finalized
  );
end;
$function$;

create or replace function public.finalize_agent_task_usage(
  p_job_id uuid,
  p_task_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_wallet jsonb;
  v_brain jsonb;
begin
  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if v_job.status not in ('completed', 'failed', 'cancelled') then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'provider_usage_unavailable', 'unknown_usage_records', v_unknown_count);
  end if;
  if v_input_tokens + v_output_tokens > 2147483647 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_wallet := public.finalize_agent_task_step_usage(p_job_id, p_task_id, p_user_id, v_job.status);
  if coalesce((v_wallet->>'finalized')::boolean, false) is not true then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', coalesce(v_wallet->>'reason', 'wallet_settlement_pending'), 'wallet', v_wallet);
  end if;

  v_brain := public.brain_finalize_usage(
    p_task_id,
    (v_input_tokens + v_output_tokens)::integer,
    v_job.status
  );

  return jsonb_build_object(
    'finalized', true,
    'status', v_job.status,
    'usage', jsonb_build_object('input_tokens', v_input_tokens, 'output_tokens', v_output_tokens),
    'wallet', v_wallet,
    'brain', v_brain
  );
end;
$function$;

revoke all on function public.finalize_agent_task_step_usage(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.finalize_agent_task_usage(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.finalize_agent_task_step_usage(uuid, uuid, uuid, text) to service_role;
grant execute on function public.finalize_agent_task_usage(uuid, uuid, uuid) to service_role;

create or replace function public.auto_finalize_agent_task_usage_from_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.job_type = 'brain_task'
    and new.task_id is not null
    and new.status in ('completed', 'failed', 'cancelled')
    and old.status is distinct from new.status then
    perform public.finalize_agent_task_usage(new.id, new.task_id, new.user_id);
  end if;
  return new;
end;
$function$;

create or replace function public.auto_finalize_agent_task_usage_from_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
begin
  if new.usage_status not in ('partial', 'completed') then
    return new;
  end if;

  select status into v_status
    from public.agent_task_jobs
   where id = new.job_id and task_id = new.task_id and user_id = new.user_id;

  if v_status in ('completed', 'failed', 'cancelled') then
    perform public.finalize_agent_task_usage(new.job_id, new.task_id, new.user_id);
  end if;
  return new;
end;
$function$;

revoke all on function public.auto_finalize_agent_task_usage_from_job() from public, anon, authenticated;
revoke all on function public.auto_finalize_agent_task_usage_from_usage() from public, anon, authenticated;

drop trigger if exists agent_task_jobs_auto_finalize_usage on public.agent_task_jobs;
create trigger agent_task_jobs_auto_finalize_usage
after update of status on public.agent_task_jobs
for each row execute function public.auto_finalize_agent_task_usage_from_job();

drop trigger if exists agent_step_usage_auto_finalize on public.agent_step_usage;
create trigger agent_step_usage_auto_finalize
after insert or update of usage_status, input_tokens, output_tokens, actual_cost on public.agent_step_usage
for each row execute function public.auto_finalize_agent_task_usage_from_usage();


-- Nested calls from the owner-checked queued-cancellation RPC can settle a hold.
-- Direct authenticated execution remains revoked; only trusted definer paths can reach this.
CREATE OR REPLACE FUNCTION public.finalize_credits(p_user_id uuid, p_task_id uuid, p_actual_cost bigint, p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0, p_model_id integer DEFAULT NULL::integer, p_source text DEFAULT 'ai_request'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_account public.suly_credit_accounts%rowtype;
  v_hold public.suly_credit_holds%rowtype;
  v_charge bigint;
  v_extra bigint;
  v_release bigint;
  v_balance bigint;
  v_reserved bigint;
  v_negative_limit bigint := 5000;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_task_id is null or p_actual_cost is null or p_actual_cost < 0
    or p_actual_cost > 1000000000 or coalesce(p_input_tokens, 0) < 0 or coalesce(p_output_tokens, 0) < 0 then
    raise exception 'invalid finalization parameters' using errcode = '22023';
  end if;

  select * into v_account from public.suly_credit_accounts where user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'account_not_found');
  end if;
  select * into v_hold from public.suly_credit_holds where task_id = p_task_id and user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'hold_not_found');
  end if;
  if v_hold.status in ('settled', 'expired') then
    return jsonb_build_object('success', true, 'already_finalized', true,
      'charged', coalesce(v_hold.charged_amount, 0), 'actual_cost', coalesce(v_hold.actual_cost, 0),
      'balance', v_account.balance, 'reserved_balance', v_account.reserved_balance);
  end if;
  if v_account.reserved_balance < v_hold.reserved_amount then
    raise exception 'reserved balance invariant violated' using errcode = '23514';
  end if;

  select coalesce(negative_balance_limit, 5000) into v_negative_limit
  from public.suly_credit_pricing where id = 1;

  -- The provider has already performed the work. Never cap settlement at the
  -- remaining wallet balance: record the full charge and carry the overage as debt.
  v_charge := p_actual_cost;
  v_extra := greatest(v_charge - v_hold.reserved_amount, 0);
  v_release := greatest(v_hold.reserved_amount - v_charge, 0);

  update public.suly_credit_accounts
    set balance = balance - v_extra + v_release,
        reserved_balance = reserved_balance - v_hold.reserved_amount,
        updated_at = now()
    where user_id = p_user_id
    returning balance, reserved_balance into v_balance, v_reserved;

  update public.suly_credit_holds
    set status = 'settled', actual_cost = p_actual_cost, charged_amount = v_charge,
        input_tokens = coalesce(p_input_tokens, 0), output_tokens = coalesce(p_output_tokens, 0),
        model_id = p_model_id, settled_at = now()
    where task_id = p_task_id;

  insert into public.suly_credit_transactions(
    user_id, hold_id, event_type, amount, balance_delta, reserved_delta,
    balance_after, reserved_after, actual_cost, input_tokens, output_tokens,
    model_id, source, reason
  ) values (
    p_user_id, p_task_id, 'settle', v_charge, v_release - v_extra, -v_hold.reserved_amount,
    v_balance, v_reserved, p_actual_cost, coalesce(p_input_tokens, 0),
    coalesce(p_output_tokens, 0), p_model_id, coalesce(nullif(p_source, ''), 'ai_request'),
    case when v_balance < -v_negative_limit
      then 'Actual provider cost exceeded reservation and crossed the configured negative-balance alert threshold'
      when v_extra > 0 then 'Actual cost exceeded the reserved amount; overage carried as negative balance'
      else null end
  );

  return jsonb_build_object('success', true, 'charged', v_charge,
    'actual_cost', p_actual_cost, 'balance', v_balance, 'reserved_balance', v_reserved,
    'overage', v_extra, 'negative_limit', v_negative_limit,
    'negative_limit_exceeded', v_balance < -v_negative_limit);
end;
$function$;

revoke all on function public.finalize_credits(uuid, uuid, bigint, integer, integer, integer, text) from public, anon, authenticated;
grant execute on function public.finalize_credits(uuid, uuid, bigint, integer, integer, integer, text) to service_role;
-- revert: drop functions finalize_agent_task_step_usage, finalize_agent_task_usage, auto_finalize_agent_task_usage_from_job, auto_finalize_agent_task_usage_from_usage (see create statements above)

-- [ok] migration ledger rows for migrations actually applied tonight
insert into supabase_migrations.schema_migrations(version, name, created_by)
values
('004', 'model_routing_and_tiers', 'manual repair 2026-12-09 (instinct task agent)'),
('007', 'model_health_monitoring', 'manual repair 2026-12-09 (instinct task agent)'),
('008', 'agent_memory_similarity_search', 'manual repair 2026-12-09 (instinct task agent)'),
('009', 'suly_credit_escrow', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115200000', 'credit_overage_and_company_cost_ledger', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115260000', 'live_credit_hold_expiry_guard', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115270000', 'credit_hold_running_request_guard', 'manual repair 2026-12-09 (instinct task agent)'),
('029', 'ai_resilience_and_model_log', 'manual repair 2026-12-09 (instinct task agent)'),
('036', 'agent_orchestration_ledger', 'manual repair 2026-12-09 (instinct task agent)'),
('038', 'model_test_and_agent_workspace', 'manual repair 2026-12-09 (instinct task agent)'),
('045', 'brain_system', 'manual repair 2026-12-09 (instinct task agent)'),
('048', 'ai_request_idempotency_and_brain_safety', 'manual repair 2026-12-09 (instinct task agent)'),
('049', 'single_use_connector_approval + composio_vault_credential', 'manual repair 2026-12-09 (instinct task agent)'),
('061', 'agent_tool_registry_and_roles', 'manual repair 2026-12-09 (instinct task agent)'),
('063', 'route_model_assignments', 'manual repair 2026-12-09 (instinct task agent)'),
('20261116133916', 'ai_model_capability_evidence', 'manual repair 2026-12-09 (instinct task agent)'),
('014', 'subscription_plans_and_system_settings', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115190000', 'suly_model_profiles_and_subscription_tiers', 'manual repair 2026-12-09 (instinct task agent)'),
('20261114222418', 'agent_task_queue_foundation_20261115', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115204000', 'agent_worker_fencing_and_tool_checkpoints', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115210000', 'agent_step_usage_ledger + media_generation_provider_registry', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115233000', 'allow_agent_usage_reconciliation', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115234500', 'allow_terminal_usage_reconciliation', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115235500', 'idempotent_terminal_usage_recording', 'manual repair 2026-12-09 (instinct task agent)'),
('013', 'global_infrastructure', 'manual repair 2026-12-09 (instinct task agent)'),
('025', 'conversation_public_sharing', 'manual repair 2026-12-09 (instinct task agent)'),
('035', 'conversation_pins_and_archive', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115220000', 'suly_projects_and_conversation_grouping + media_generation_job_records', 'manual repair 2026-12-09 (instinct task agent)'),
('20261119141200', 'conversation_favorites', 'manual repair 2026-12-09 (instinct task agent)'),
('054', 'message_editing', 'manual repair 2026-12-09 (instinct task agent)'),
('040', 'shared_task_memory', 'manual repair 2026-12-09 (instinct task agent)'),
('039', 'quick_replies_cache', 'manual repair 2026-12-09 (instinct task agent)'),
('20261118190000', 'user_learned_skills', 'manual repair 2026-12-09 (instinct task agent)'),
('011', 'closed_text_beta_hardening', 'manual repair 2026-12-09 (instinct task agent)'),
('20261116101305', 'feature_activation_attempt_throttle', 'manual repair 2026-12-09 (instinct task agent)'),
('050', 'tavily_vault_credential + cloudinary_vault_config', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115240000', 'effective_subscription_entitlements', 'manual repair 2026-12-09 (instinct task agent)'),
('052', 'gmail_task_model', 'manual repair 2026-12-09 (instinct task agent)'),
('057', 'agent_modes_and_granular_capabilities', 'manual repair 2026-12-09 (instinct task agent)'),
('060', 'durable_task_lifecycle', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115230000', 'subscription_entitlement_ledger', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115030000', 'agent_task_scheduler_token_guard', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115203000', 'agent_task_exact_usage_settlement', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115224500', 'agent_terminal_usage_settlement', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115235000', 'agent_terminal_settlement_sweep_atomic', 'manual repair 2026-12-09 (instinct task agent)'),
('20261115140000', 'agent_task_scheduler_cron_dispatch', 'manual repair 2026-12-09 (instinct task agent)')
on conflict (version) do nothing;
-- revert: delete from supabase_migrations.schema_migrations where created_by = 'manual repair 2026-12-09 (instinct task agent)';

-- [ok] drop superseded 3-arg claim_agent_task_jobs overload
drop function if exists public.claim_agent_task_jobs(text, integer, integer);
-- revert: re-apply 20261114222418_agent_task_queue_foundation_20261115.sql

-- [ok] applied migration file 20261114222959_agent_task_user_scoped_worker_and_status.sql (verbatim)
-- Restrict job claims to the authenticated user's queue and expose a safe status projection.
-- The queue table itself remains service-role-only; clients never read its payload or lease columns.

create or replace function public.claim_agent_task_jobs(
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 120,
  p_user_id uuid default null
)
returns setof public.agent_task_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10));
  v_lease integer := greatest(30, least(coalesce(p_lease_seconds, 120), 900));
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;
  update public.agent_task_jobs
     set status = 'failed', locked_by = null, lease_until = null,
         error_code = coalesce(error_code, 'lease_expired_max_attempts'),
         error_message = coalesce(error_message, 'Worker lease expired after maximum attempts.'),
         completed_at = now(), updated_at = now()
   where status = 'running' and lease_until <= now() and attempt_count >= max_attempts
     and (p_user_id is null or user_id = p_user_id);
  return query
  with candidates as (
    select j.id from public.agent_task_jobs j
     where ((j.status = 'queued' and j.available_at <= now())
       or (j.status = 'running' and j.lease_until <= now() and j.attempt_count < j.max_attempts))
       and (p_user_id is null or j.user_id = p_user_id)
     order by j.priority desc, j.available_at asc, j.created_at asc
     for update skip locked limit v_limit
  )
  update public.agent_task_jobs j
     set status = 'running', attempt_count = j.attempt_count + 1,
         locked_by = p_worker_id, lease_until = now() + make_interval(secs => v_lease),
         started_at = coalesce(j.started_at, now()), updated_at = now()
    from candidates c where j.id = c.id returning j.*;
end;
$$;
revoke all on function public.claim_agent_task_jobs(text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_agent_task_jobs(text,integer,integer,uuid) to service_role;

create or replace function public.get_agent_task_job_status(p_job_id uuid)
returns table(job_id uuid,status text,task_id uuid,result jsonb,error_code text,error_message text,updated_at timestamptz,completed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select j.id,j.status,
    case when jsonb_typeof(j.payload->'task_id') = 'string' then (j.payload->>'task_id')::uuid else null end,
    j.result,j.error_code,j.error_message,j.updated_at,j.completed_at
  from public.agent_task_jobs j
  where j.id = p_job_id and j.user_id = (select auth.uid())
  limit 1;
$$;
revoke all on function public.get_agent_task_job_status(uuid) from public,anon;
grant execute on function public.get_agent_task_job_status(uuid) to authenticated;
comment on function public.get_agent_task_job_status(uuid) is 'Returns only the caller-owned task status; does not expose queued payload or internal worker lease data.';
-- revert: see the file's create statements; these replace queue functions

-- [ok] applied migration file 20261114223419_agent_task_single_active_job_per_user.sql (verbatim)
create or replace function public.claim_agent_task_jobs(
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 120,
  p_user_id uuid default null
)
returns setof public.agent_task_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10));
  v_lease integer := greatest(30, least(coalesce(p_lease_seconds, 120), 900));
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;

  -- Serialize claims for one user and keep only one active task per account.
  if p_user_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
    if exists (
      select 1 from public.agent_task_jobs active_job
      where active_job.user_id = p_user_id
        and active_job.status = 'running'
        and active_job.lease_until > now()
    ) then
      return;
    end if;
  end if;

  update public.agent_task_jobs
     set status = 'failed', locked_by = null, lease_until = null,
         error_code = coalesce(error_code, 'lease_expired_max_attempts'),
         error_message = coalesce(error_message, 'Worker lease expired after maximum attempts.'),
         completed_at = now(), updated_at = now()
   where status = 'running' and lease_until <= now() and attempt_count >= max_attempts
     and (p_user_id is null or user_id = p_user_id);

  return query
  with candidates as (
    select j.id from public.agent_task_jobs j
     where ((j.status = 'queued' and j.available_at <= now())
       or (j.status = 'running' and j.lease_until <= now() and j.attempt_count < j.max_attempts))
       and (p_user_id is null or j.user_id = p_user_id)
     order by j.priority desc, j.available_at asc, j.created_at asc
     for update skip locked limit v_limit
  )
  update public.agent_task_jobs j
     set status = 'running', attempt_count = j.attempt_count + 1,
         locked_by = p_worker_id, lease_until = now() + make_interval(secs => v_lease),
         started_at = coalesce(j.started_at, now()), updated_at = now()
    from candidates c where j.id = c.id returning j.*;
end;
$$;
revoke all on function public.claim_agent_task_jobs(text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_agent_task_jobs(text,integer,integer,uuid) to service_role;
-- revert: see the file's create statements; these replace queue functions

-- [ok] applied migration file 20261115011500_agent_task_global_claim_and_lease_guard.sql (verbatim)
-- Harden global worker claims and reject completions from expired leases.
-- Global workers claim at most one job per user and share a bounded active-job budget.

create or replace function public.claim_agent_task_jobs(
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 120,
  p_user_id uuid default null
)
returns setof public.agent_task_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10));
  v_lease integer := greatest(30, least(coalesce(p_lease_seconds, 120), 900));
  v_active integer := 0;
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;

  if p_user_id is not null then
    -- User wake-ups and global workers share the same per-user lock.
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
    if exists (
      select 1 from public.agent_task_jobs active_job
      where active_job.user_id = p_user_id
        and active_job.status = 'running'
        and active_job.lease_until > now()
    ) then
      return;
    end if;
  else
    -- Serialize global batches and keep the scheduler's active workload bounded.
    perform pg_advisory_xact_lock(hashtextextended('agent_task_global_claim_v1', 0));
    select count(*)::integer into v_active
      from public.agent_task_jobs
     where status = 'running' and lease_until > now();
    v_limit := least(v_limit, greatest(0, 5 - v_active));
    if v_limit = 0 then
      return;
    end if;
  end if;

  update public.agent_task_jobs
     set status = 'failed',
         locked_by = null,
         lease_until = null,
         error_code = coalesce(error_code, 'lease_expired_max_attempts'),
         error_message = coalesce(error_message, 'Worker lease expired after maximum attempts.'),
         completed_at = now(),
         updated_at = now()
   where status = 'running'
     and lease_until <= now()
     and attempt_count >= max_attempts
     and (p_user_id is null or user_id = p_user_id);

  return query
  with eligible_users as (
    select
      j.user_id,
      max(j.priority) as priority,
      min(j.available_at) as available_at,
      min(j.created_at) as created_at
    from public.agent_task_jobs j
    where (
      (j.status = 'queued' and j.available_at <= now())
      or (j.status = 'running' and j.lease_until <= now() and j.attempt_count < j.max_attempts)
    )
      and (p_user_id is null or j.user_id = p_user_id)
      and not exists (
        select 1
        from public.agent_task_jobs active_job
        where active_job.user_id = j.user_id
          and active_job.status = 'running'
          and active_job.lease_until > now()
      )
    group by j.user_id
  ),
  locked_users as (
    select eu.user_id
    from eligible_users eu
    where p_user_id is not null
       or pg_try_advisory_xact_lock(hashtextextended(eu.user_id::text, 0))
    order by eu.priority desc, eu.available_at asc, eu.created_at asc
    limit v_limit
  ),
  ranked_jobs as (
    select
      j.id,
      row_number() over (
        partition by j.user_id
        order by j.priority desc, j.available_at asc, j.created_at asc
      ) as user_rank
    from public.agent_task_jobs j
    join locked_users u on u.user_id = j.user_id
    where (
      (j.status = 'queued' and j.available_at <= now())
      or (j.status = 'running' and j.lease_until <= now() and j.attempt_count < j.max_attempts)
    )
  ),
  candidates as (
    select j.id
    from public.agent_task_jobs j
    join ranked_jobs r on r.id = j.id
    where r.user_rank = 1
    order by j.priority desc, j.available_at asc, j.created_at asc
    for update of j skip locked
    limit v_limit
  )
  update public.agent_task_jobs j
     set status = 'running',
         attempt_count = j.attempt_count + 1,
         locked_by = p_worker_id,
         lease_until = now() + make_interval(secs => v_lease),
         started_at = coalesce(j.started_at, now()),
         updated_at = now()
    from candidates c
   where j.id = c.id
  returning j.*;
end;
$$;

create or replace function public.finish_agent_task_job(
  p_job_id uuid,
  p_worker_id text,
  p_status text,
  p_result jsonb default null,
  p_error_code text default null,
  p_error_message text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid_terminal_status' using errcode = '22023';
  end if;

  update public.agent_task_jobs
     set status = p_status,
         result = case when p_status = 'completed' then p_result else result end,
         error_code = case when p_status = 'completed' then null else left(p_error_code, 120) end,
         error_message = case when p_status = 'completed' then null else left(p_error_message, 2000) end,
         locked_by = null,
         lease_until = null,
         completed_at = now(),
         updated_at = now()
   where id = p_job_id
     and status = 'running'
     and locked_by = p_worker_id
     and lease_until > now();

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.claim_agent_task_jobs(text, integer, integer, uuid) from public, anon, authenticated;
revoke all on function public.finish_agent_task_job(uuid, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.claim_agent_task_jobs(text, integer, integer, uuid) to service_role;
grant execute on function public.finish_agent_task_job(uuid, text, text, jsonb, text, text) to service_role;
-- revert: see the file's create statements; these replace queue functions

-- [ok] applied migration file 20261115150000_agent_task_retry_backoff.sql (verbatim)
-- Convert expired worker leases back to queued work with bounded exponential backoff.
-- A lease can be reclaimed only after its backoff expires; exhausted jobs stay terminal.
create or replace function public.claim_agent_task_jobs(
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 120,
  p_user_id uuid default null
)
returns setof public.agent_task_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10));
  v_lease integer := greatest(30, least(coalesce(p_lease_seconds, 120), 900));
  v_active integer := 0;
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;

  if p_user_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
    if exists (
      select 1 from public.agent_task_jobs active_job
      where active_job.user_id = p_user_id
        and active_job.status = 'running'
        and active_job.lease_until > now()
    ) then
      return;
    end if;
  else
    perform pg_advisory_xact_lock(hashtextextended('agent_task_global_claim_v1', 0));
    select count(*)::integer into v_active
      from public.agent_task_jobs
     where status = 'running' and lease_until > now();
    v_limit := least(v_limit, greatest(0, 5 - v_active));
    if v_limit = 0 then
      return;
    end if;
  end if;

  -- Exhausted leases become terminal before any retry is considered.
  update public.agent_task_jobs
     set status = 'failed',
         locked_by = null,
         lease_until = null,
         error_code = coalesce(error_code, 'lease_expired_max_attempts'),
         error_message = coalesce(error_message, 'Worker lease expired after maximum attempts.'),
         completed_at = now(),
         updated_at = now()
   where status = 'running'
     and lease_until <= now()
     and attempt_count >= max_attempts
     and (p_user_id is null or user_id = p_user_id);

  -- Requeue interrupted work exactly once. available_at prevents subsequent
  -- scheduler ticks from continually extending the same backoff window.
  update public.agent_task_jobs
     set status = 'queued',
         locked_by = null,
         lease_until = null,
         available_at = now() + make_interval(secs =>
           least(300, (15 * power(2, greatest(0, attempt_count - 1)))::integer)
         ),
         error_code = coalesce(error_code, 'worker_lease_expired'),
         error_message = coalesce(error_message, 'Worker lease expired; task scheduled for retry.'),
         updated_at = now()
   where status = 'running'
     and lease_until <= now()
     and attempt_count < max_attempts
     and available_at <= now()
     and (p_user_id is null or user_id = p_user_id);

  return query
  with eligible_users as (
    select
      j.user_id,
      max(j.priority) as priority,
      min(j.available_at) as available_at,
      min(j.created_at) as created_at
    from public.agent_task_jobs j
    where j.status = 'queued'
      and j.available_at <= now()
      and (p_user_id is null or j.user_id = p_user_id)
      and not exists (
        select 1
        from public.agent_task_jobs active_job
        where active_job.user_id = j.user_id
          and active_job.status = 'running'
          and active_job.lease_until > now()
      )
    group by j.user_id
  ),
  locked_users as (
    select eu.user_id
    from eligible_users eu
    where p_user_id is not null
       or pg_try_advisory_xact_lock(hashtextextended(eu.user_id::text, 0))
    order by eu.priority desc, eu.available_at asc, eu.created_at asc
    limit v_limit
  ),
  ranked_jobs as (
    select
      j.id,
      row_number() over (
        partition by j.user_id
        order by j.priority desc, j.available_at asc, j.created_at asc
      ) as user_rank
    from public.agent_task_jobs j
    join locked_users u on u.user_id = j.user_id
    where j.status = 'queued'
      and j.available_at <= now()
  ),
  candidates as (
    select j.id
    from public.agent_task_jobs j
    join ranked_jobs r on r.id = j.id
    where r.user_rank = 1
    order by j.priority desc, j.available_at asc, j.created_at asc
    for update of j skip locked
    limit v_limit
  )
  update public.agent_task_jobs j
     set status = 'running',
         attempt_count = j.attempt_count + 1,
         locked_by = p_worker_id,
         lease_until = now() + make_interval(secs => v_lease),
         started_at = coalesce(j.started_at, now()),
         updated_at = now()
    from candidates c
   where j.id = c.id
  returning j.*;
end;
$$;

revoke all on function public.claim_agent_task_jobs(text, integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_agent_task_jobs(text, integer, integer, uuid) to service_role;

comment on function public.claim_agent_task_jobs(text, integer, integer, uuid) is
  'Claims one queued job per user; expired leases are requeued once with bounded exponential backoff, and exhausted attempts become terminal.';
-- revert: see the file's create statements; these replace queue functions

-- [ok] applied migration file 20261115190000_safe_queued_agent_task_cancellation.sql (verbatim)
-- Safe user cancellation for tasks that have not been claimed by a worker.
-- Running work is deliberately not cancelled until provider abort and partial-usage
-- settlement can be coordinated end-to-end; this RPC never mutates a running lease.

alter table public.brain_task_contexts
  drop constraint if exists brain_task_contexts_status_check;
alter table public.brain_task_contexts
  add constraint brain_task_contexts_status_check
  check (status = any (array['running','completed','failed','cancelled']::text[]));

alter table public.brain_task_steps
  drop constraint if exists brain_task_steps_status_check;
alter table public.brain_task_steps
  add constraint brain_task_steps_status_check
  check (status = any (array['pending','running','completed','failed','cancelled']::text[]));

alter table public.brain_usage_events
  drop constraint if exists brain_usage_events_status_check;
alter table public.brain_usage_events
  add constraint brain_usage_events_status_check
  check (status = any (array['reserved','completed','failed','cancelled']::text[]));

create or replace function public.brain_finalize_usage(
  p_task_id uuid,
  p_actual_tokens integer,
  p_status text default 'completed'
)
returns jsonb
language plpgsql
security definer
set search_path = 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_event public.brain_usage_events%rowtype;
  v_actual integer := greatest(0, coalesce(p_actual_tokens, 0));
  v_overage integer := 0;
  v_status text;
begin
  -- Direct RPC execution remains service-role-only by ACL. Authenticated is
  -- accepted here solely for the owner-checked SECURITY DEFINER cancellation RPC.
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_status not in ('failed', 'completed', 'cancelled') then
    raise exception 'invalid_usage_status' using errcode = '22023';
  end if;

  select * into v_event
    from public.brain_usage_events
   where task_id = p_task_id
   for update;

  if not found then
    raise exception 'usage reservation not found' using errcode = 'P0002';
  end if;

  if v_event.status <> 'reserved' then
    return jsonb_build_object(
      'finalized', false,
      'status', v_event.status,
      'actual_tokens', v_event.actual_tokens,
      'overage_tokens', v_event.overage_tokens
    );
  end if;

  v_overage := greatest(0, v_actual - v_event.reserved_tokens);
  v_status := p_status;

  update public.brain_usage_daily
     set tokens_reserved = greatest(0, tokens_reserved - v_event.reserved_tokens),
         tokens_used = tokens_used + v_actual
   where user_id = v_event.user_id
     and usage_date = v_event.usage_date;

  update public.brain_usage_events
     set actual_tokens = v_actual,
         overage_tokens = v_overage,
         status = v_status,
         completed_at = now()
   where task_id = p_task_id;

  return jsonb_build_object(
    'finalized', true,
    'actual_tokens', v_actual,
    'overage_tokens', v_overage,
    'status', v_status
  );
end;
$function$;

revoke all on function public.brain_finalize_usage(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.brain_finalize_usage(uuid, integer, text) to service_role;

create or replace function public.cancel_agent_task_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_job public.agent_task_jobs%rowtype;
  v_usage_exists boolean := false;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id
     and user_id = v_user_id
   for update;

  if not found then
    return jsonb_build_object('success', false, 'reason', 'not_found');
  end if;

  if v_job.status <> 'queued' then
    return jsonb_build_object(
      'success', false,
      'status', v_job.status,
      'reason', case when v_job.status = 'running' then 'already_running' else 'already_terminal' end
    );
  end if;

  update public.agent_task_jobs
     set status = 'cancelled',
         locked_by = null,
         lease_until = null,
         error_code = 'user_cancelled',
         error_message = 'The user cancelled this task before a worker claimed it.',
         completed_at = now(),
         updated_at = now()
   where id = p_job_id
     and user_id = v_user_id
     and status = 'queued';

  if v_job.task_id is not null then
    update public.brain_task_contexts
       set status = 'cancelled',
           updated_at = now()
     where task_id = v_job.task_id
       and user_id = v_user_id
       and status = 'running';

    update public.brain_task_steps
       set status = 'cancelled'
     where task_id = v_job.task_id
       and status in ('pending', 'running')
       and exists (
         select 1 from public.brain_task_contexts context_row
          where context_row.task_id = v_job.task_id
            and context_row.user_id = v_user_id
       );

    select exists (
      select 1 from public.brain_usage_events
       where task_id = v_job.task_id
         and user_id = v_user_id
         and status = 'reserved'
    ) into v_usage_exists;

    if v_usage_exists then
      perform public.brain_finalize_usage(v_job.task_id, 0, 'cancelled');
    end if;
  end if;

  return jsonb_build_object('success', true, 'status', 'cancelled');
end;
$$;

revoke all on function public.cancel_agent_task_job(uuid) from public, anon;
grant execute on function public.cancel_agent_task_job(uuid) to authenticated;

comment on function public.cancel_agent_task_job(uuid) is
  'Atomically cancels only caller-owned queued tasks and releases their unused Brain usage reservation. Running tasks are not mutated.';
-- revert: see the file's create statements; these replace queue functions

-- [ok] ledger rows for the five queue migrations applied in this step
insert into supabase_migrations.schema_migrations(version, name, created_by) values
('20261114222959','agent_task_user_scoped_worker_and_status','manual repair 2026-12-09 (instinct task agent)'),
('20261114223419','agent_task_single_active_job_per_user','manual repair 2026-12-09 (instinct task agent)'),
('20261115011500','agent_task_global_claim_and_lease_guard','manual repair 2026-12-09 (instinct task agent)'),
('20261115150000','agent_task_retry_backoff','manual repair 2026-12-09 (instinct task agent)'),
('20261115190000','safe_queued_agent_task_cancellation','manual repair 2026-12-09 (instinct task agent)')
on conflict (version) do nothing;
-- revert: delete from supabase_migrations.schema_migrations where created_by='manual repair 2026-12-09 (instinct task agent)' and version in ('20261114222959','20261114223419','20261115011500','20261115150000','20261115190000');

-- [ok] drop interim record_model_health_failure(integer,...)
drop function if exists public.record_model_health_failure(integer, text, text, text, text, integer, integer);
-- revert: -- revert: recreate the interim body recorded earlier in this file

-- [ok] apply 20261115275000_legacy_model_health_rpc_compat.sql (repo shim, verbatim)
-- Keep the legacy CircuitBreaker caller compatible with the canonical model-health ledger.
-- record_ai_model_attempt() already persists the failure and performs auto-restriction.
-- This shim only returns that canonical state; it deliberately does not count the failure twice.
begin;

create or replace function public.record_model_health_failure(
  p_model_id text,
  p_provider text,
  p_model_name text,
  p_failure_type text,
  p_failure_reason text,
  p_response_time_ms integer default null,
  p_status_code integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $compat$
declare
  v_model_id integer;
  v_auto_suspended boolean := false;
  v_failure_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if p_model_id is null or p_model_id !~ '^[0-9]{1,10}$' then
    raise exception 'Invalid model id' using errcode = '22023';
  end if;
  v_model_id := p_model_id::integer;

  if v_model_id <= 0 or not exists (
    select 1 from public.ai_models where id = v_model_id
  ) then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;

  if p_response_time_ms is not null and p_response_time_ms < 0 then
    raise exception 'Invalid response time' using errcode = '22023';
  end if;

  select coalesce(h.auto_restricted, false),
         coalesce(h.consecutive_failures, 0)
    into v_auto_suspended, v_failure_count
  from public.ai_models m
  left join public.ai_model_health h on h.model_id = m.id
  where m.id = v_model_id;

  return jsonb_build_object(
    'auto_suspended', v_auto_suspended,
    'failure_count', v_failure_count
  );
end;
$compat$;

revoke all on function public.record_model_health_failure(text,text,text,text,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.record_model_health_failure(text,text,text,text,text,integer,integer)
  to service_role;

comment on function public.record_model_health_failure(text,text,text,text,text,integer,integer) is
  'Compatibility shim for the legacy ai-router CircuitBreaker caller. Failure persistence and auto-restriction are handled by record_ai_model_attempt; this function only returns the canonical health state to avoid duplicate counting.';

commit;
-- revert: -- revert: drop function public.record_model_health_failure(text,text,text,text,text,integer,integer);

-- [ok] ledger row
insert into supabase_migrations.schema_migrations(version, name, created_by) values ('20261115275000','legacy_model_health_rpc_compat','manual repair 2026-12-09 (instinct task agent)') on conflict (version) do nothing;
-- revert: delete from supabase_migrations.schema_migrations where version='20261115275000';

-- ---------------------------------------------------------------------------
-- 2026-12-09 03:12 EET - task agent "first real tool call" (agent-01M9C4F314CKMXB1S7XSQGCFSV)
-- ai-router agent loop 500: persistAgentLoopStep writes agent_workspace_steps.current_step/.tool
-- and updateTaskLedger writes task_ledger.kind/.tool, but no migration ever created those columns.
-- The checkpoint UPDATE failed, so the loop threw before its first tool call (edge log:
-- "Durable Agent loop checkpoint could not be saved."). Two additive, nullable columns sets:
alter table public.agent_workspace_steps add column if not exists current_step text, add column if not exists tool text;
alter table public.task_ledger add column if not exists kind text, add column if not exists tool text;
-- revert:
-- alter table public.agent_workspace_steps drop column if exists current_step, drop column if exists tool;
-- alter table public.task_ledger drop column if exists kind, drop column if exists tool;

-- Temporary probe switch, applied and reverted the same night: ai_models id 3 (gemini-3.5-flash-lite)
-- gained a gmail capability for one agent-mode probe, then it was removed. End state is the original four keys.
-- update public.ai_models set capabilities_json = capabilities_json || '{"gmail":true}'::jsonb where id = 3;
-- update public.ai_models set capabilities_json = capabilities_json - 'gmail' where id = 3;

-- Composio Platform API key stored in Vault only (value not recorded here):
-- insert into public.composio_integration_settings (id, api_key_vault_id, updated_at)
--   values (true, vault.create_secret('<key>', 'suly-composio-api-key', 'Composio API key'), now());
-- revert: delete from public.composio_integration_settings where id = true;
--         delete the vault secret named 'suly-composio-api-key'.

-- ---------------------------------------------------------------------------
-- 2026-12-09 03:41 EET - ai-router deployment verification lessons
-- A deploy may return 201 and increment the function version while serving bytes
-- from a different commit if the uploaded artifact path comes from a stale worktree.
-- Before upload, verify the artifact's expected SHA-256; rebuild from the commit and
-- confirm the committed artifact matches the build output and git status is clean.
-- After every deploy, fetch the served body and count a build-specific marker there.
-- A successful API response or version bump alone does not prove the intended build landed.
