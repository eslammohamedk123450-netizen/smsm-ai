-- 20261210090600_order_rows_must_resolve.sql
--
-- A model that cannot be resolved should never be in the order.
--
-- At 03:34 four rows in his order failed at 0ms with credential_unavailable before a
-- working model answered: ~recursive/flint-latest:free, meta/muse-ember-1.1:free,
-- nvidia/nemotron-3-ultra-550b-a55b:free and gemini-3.8-flash. All four exist at their
-- providers under exactly those names. None of them was listed in any key's model list,
-- so the resolver found no key and the turn paid four dead attempts.
--
-- The order rows came from the seed in 20261210040100_free_model_placement, which is a
-- static list; the keys' model lists were registered separately. Nothing checked that
-- every order row is covered by a key, so the same defect is waiting on every new
-- account that gets the seed.
--
-- This adds the check, as a function the admin screen and any test can call. A row that
-- comes back here is a row that cannot run.

begin;

create or replace function public.suly_order_unresolvable()
returns table (job text, order_position integer, model_identifier text, provider_id integer, reason text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select o.job,
         o.order_position,
         o.model_identifier,
         o.provider_id,
         case
           when not exists (select 1 from public.ai_models m
                             where m.model_identifier = o.model_identifier and m.enabled)
             then 'no enabled model row with this identifier'
           else 'no active key lists this model'
         end
    from public.suly_model_order o
    left join public.ai_providers p on p.id = o.provider_id
   where o.enabled
     -- The gateway bills his own account and its key comes from the vault slot, not from
     -- ai_provider_keys, so it resolves without a key row. Exempt, and said out loud.
     and coalesce(p.base_url, '') not ilike '%suly.cloud%'
     and not exists (
       select 1 from public.ai_provider_keys k
        where k.status = 'active'
          and o.model_identifier = any (k.models))
   order by o.order_position;
$$;

revoke all on function public.suly_order_unresolvable() from public;
grant execute on function public.suly_order_unresolvable() to service_role;

-- The four rows this found are fixed by mapping, not by deletion: every one of those
-- models exists at its provider, and the keys simply did not list them.
update public.ai_provider_keys
   set models = (select array(select distinct unnest(models || array['~recursive/flint-latest:free', 'meta/muse-ember-1.1:free', 'nvidia/nemotron-3-ultra-550b-a55b:free']))),
       updated_at = now()
 where provider_id = 7
   and status = 'active';

update public.ai_provider_keys
   set models = (select array(select distinct unnest(models || array['gemini-3.8-flash']))),
       updated_at = now()
 where provider_id = 2
   and status = 'active';

commit;

-- Rollback
-- begin;
--   drop function if exists public.suly_order_unresolvable();
--   -- the model-list additions are additive and harmless; remove the four identifiers by
--   -- name from the affected keys if they must go:
--   -- update ai_provider_keys set models = array_remove(models, 'gemini-3.8-flash') where provider_id = 2;
-- commit;
