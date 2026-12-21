-- Back to the lane read that ignores `enabled`, for a caller that needs the old shape.
create or replace function public.suly_lane_models_with_key(p_lane text)
returns jsonb
language plpgsql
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
