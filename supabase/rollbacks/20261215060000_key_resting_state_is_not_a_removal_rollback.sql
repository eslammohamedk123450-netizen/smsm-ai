-- Rollback for 20261215060000_key_resting_state_is_not_a_removal.sql
--
-- Puts the order's gate back to the body it had before: a key on a cooldown does not resolve the
-- model. That is the behaviour that refused a legitimate reorder and dropped a model out of the
-- pool, so this exists only to undo the change, never as a resting state to prefer.
create or replace function public.suly_model_is_keyed(p_model_identifier text, p_provider_id integer)
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select exists (
           select 1
             from public.ai_provider_keys k
            where k.provider_id = p_provider_id
              and k.status <> 'disabled'
              and (k.cooldown_until is null or k.cooldown_until <= now())
              and (cardinality(k.models) = 0 or p_model_identifier = any (k.models))
         )
      or exists (
           select 1
             from public.ai_providers p
            where p.id = p_provider_id
              and coalesce(p.base_url, '') ilike '%suly.cloud%'
         );
$$;

revoke all on function public.suly_model_is_keyed(text, integer) from public;
grant execute on function public.suly_model_is_keyed(text, integer) to service_role;
