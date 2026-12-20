-- suly_lane_models_with_key reads a lane and each model's key in one answer, so the direct path pays
-- one round trip instead of three. It was created STABLE, and it calls
-- suly_service_get_active_provider_key, which is VOLATILE: that function refreshes ai_provider_key_live
-- with an insert ... on conflict do update.
--
-- A STABLE function may not perform a write, and the call does not fail at planning time - it fails at
-- runtime with "INSERT is not allowed in a non-volatile function". On 17 Dec that turned every direct
-- path turn into chat_lane_unavailable, which the door answers with its failure sentence: the site
-- replied to every message with that sentence from 17:08 while the lane itself was healthy. The RPC
-- has to be VOLATILE because the thing it calls is.
--
-- The body is unchanged from the version created on 17 Dec; only the volatility differs. VOLATILE also
-- means PostgREST will not cache a plan across calls, which is what reading a key that can change
-- requires anyway.
create or replace function public.suly_lane_models_with_key(p_lane text)
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_out jsonb;
begin
  select jsonb_agg(jsonb_build_object(
           'id', m.id,
           'provider_id', m.provider_id,
           'model_identifier', m.model_identifier,
           'name', m.name,
           'api_key', k.api_key,
           'configured', k.configured
         ) order by t.ord)
    into v_out
  from unnest(public.suly_lane_models(p_lane)) with ordinality as t(id, ord)
  join public.ai_models m on m.id = t.id
  cross join lateral public.suly_service_get_active_provider_key(m.provider_id, m.model_identifier) k;
  if v_out is null then
    raise exception 'Lane has no readable models: %', p_lane using errcode = 'P0002';
  end if;
  return v_out;
end;
$function$;
