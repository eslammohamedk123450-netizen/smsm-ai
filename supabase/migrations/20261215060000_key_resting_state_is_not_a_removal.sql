-- A key that is resting is not a key that is gone.
--
-- suly_model_is_keyed is the order's gate: it answers "can this model run" when a row in
-- suly_model_order is enabled, and it is also what decides whether a model stays in the computed
-- pool. Its own comment has always said that a key on a short trouble cooldown is still the key the
-- router will serve once the cooldown ends, and that a model must not disappear from the order in
-- the meantime. Its body did the opposite: it filtered `k.cooldown_until <= now()`, so a cooling key
-- made the model unresolvable. On 15 Dec that refused a legitimate reorder of qwen/qwen3.8-27b with
-- "order row does not resolve: no active key lists ..." and it dropped the model out of the planner
-- pool while Groq's two keys were cooling after rate limits.
--
-- The two questions are different and both answers are right:
--   * the order asks whether the model has a key that can serve it at all, so a resting key counts;
--   * the router asks for a key to spend right now, so suly_service_get_active_provider_key keeps
--     the cooldown clause and never hands out a resting key.
-- This migration changes only the first. The router's function is untouched.
create or replace function public.suly_model_is_keyed(p_model_identifier text, p_provider_id integer)
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  -- A key that can serve this model is a key that is not disabled and that lists it. A cooldown is
  -- a rest, not a removal: the router's own key path is the place that refuses to spend a resting
  -- key, and the order must not disappear in the meantime.
  select exists (
           select 1
             from public.ai_provider_keys k
            where k.provider_id = p_provider_id
              and k.status <> 'disabled'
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
