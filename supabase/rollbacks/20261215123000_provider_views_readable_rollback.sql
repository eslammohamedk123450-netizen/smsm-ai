-- Rollback for 20261215123000_provider_views_readable.
--
-- Restores the three views exactly as 011 and 20261209233000 created them - all security_invoker over
-- public.ai_providers - and drops the helper. Running this puts back the state in which every
-- signed-in caller gets 42501 from the two key views, so it is only for undoing the change, not for
-- reverting a mistake in it.

begin;

drop function if exists public.suly_provider_identity();
drop function if exists public.suly_provider_catalog();

create or replace view public.suly_provider_key_status
with (security_invoker = true) as
select
  k.provider_id,
  p.name as provider_name,
  p.provider_type,
  k.id as key_id,
  k.label,
  k.account_hint,
  k.status,
  k.priority,
  k.models,
  coalesce(
    array_agg(l.model_identifier order by l.model_identifier) filter (where l.model_identifier is not null),
    '{}'::text[]
  ) as live_for_models,
  k.last_probe_at,
  k.last_probe_status,
  k.last_probe_latency_ms,
  k.last_probe_model_count,
  k.last_error_code,
  k.last_error_at,
  k.cooldown_until,
  k.consecutive_failures
from public.ai_provider_keys k
join public.ai_providers p on p.id = k.provider_id
left join public.ai_provider_key_live l on l.key_id = k.id
group by
  k.provider_id, p.name, p.provider_type, k.id, k.label, k.account_hint, k.status,
  k.priority, k.models, k.last_probe_at, k.last_probe_status, k.last_probe_latency_ms,
  k.last_probe_model_count, k.last_error_code, k.last_error_at, k.cooldown_until,
  k.consecutive_failures;

create or replace view public.suly_provider_key_switch_log
with (security_invoker = true) as
select
  e.id,
  e.created_at,
  p.name as provider_name,
  e.model_identifier,
  e.event,
  e.reason_code,
  e.detail,
  fk.label as from_label,
  tk.label as to_label
from public.ai_provider_key_events e
join public.ai_providers p on p.id = e.provider_id
left join public.ai_provider_keys fk on fk.id = e.from_key_id
left join public.ai_provider_keys tk on tk.id = e.to_key_id;

create or replace view public.ai_providers_catalog
with (security_invoker = true)
as
select
  id,
  name,
  provider_type,
  base_url,
  enabled,
  priority,
  timeout_seconds,
  description,
  last_test_status,
  last_tested_at,
  created_at,
  updated_at
from public.ai_providers;

revoke all on public.ai_providers_catalog from public, anon;
grant select on public.ai_providers_catalog to authenticated;

commit;
