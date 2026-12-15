-- Rollback for 20261215141000_provider_key_tables_close.
--
-- Puts back the state this migration removed: SELECT for `authenticated` on the three provider key
-- tables, the two views reading them directly with the invoker's privileges, and EXECUTE for PUBLIC on
-- the two vault functions. Running it restores a state where a policy is the only thing between a
-- signed-in user and the key pointers, so it is for undoing the change, not for reverting a mistake.

begin;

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
join public.suly_provider_identity() p on p.id = k.provider_id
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
join public.suly_provider_identity() p on p.id = e.provider_id
left join public.ai_provider_keys fk on fk.id = e.from_key_id
left join public.ai_provider_keys tk on tk.id = e.to_key_id;

drop function if exists public.suly_provider_key_rows();
drop function if exists public.suly_provider_key_switch_rows();

grant select on public.ai_provider_keys to authenticated;
grant select on public.ai_provider_key_live to authenticated;
grant select on public.ai_provider_key_events to authenticated;

grant execute on function public.suly_service_vault_use_secret(uuid, text, text) to public;
grant execute on function public.suly_service_vault_use_secret_slot(uuid, text, text) to public;

commit;
