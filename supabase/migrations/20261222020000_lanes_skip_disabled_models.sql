-- A lane names the models for one job; `ai_models.enabled` says which of them may serve.
--
-- The lane read never looked at it. Measured on 22 Dec, on the rows themselves: all seven lanes name
-- at least one disabled model, `judgement` is [3 disabled, 20], `tools` is [15 disabled, 20], and
-- `vision` is a single model that is switched off - so a lane whose first entry is disabled served
-- the disabled model, on the direct path and in the loop alike. The owner's switch lost to a list he
-- keeps by hand, which is the same shape as the settings row that overrode his order the same night.
--
-- The fix is in the read, not in the data: a disabled model is not a candidate, and a lane with none
-- left says so in one sentence instead of quietly serving one he turned off. `suly_lane_models` keeps
-- returning the lane as it is written, because it is the declaration the admin screens read - hiding
-- the disabled entries there would hide the lane itself.
--
-- The row also carries `enabled` now, so a caller can see why a model is not in the answer.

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
           'enabled', m.enabled,
           'api_key', k.api_key,
           'configured', k.configured
         ) order by t.ord)
    into v_out
  from unnest(public.suly_lane_models(p_lane)) with ordinality as t(id, ord)
  join public.ai_models m on m.id = t.id
  cross join lateral public.suly_service_get_active_provider_key(m.provider_id, m.model_identifier) k
  where m.enabled;
  if v_out is null then
    raise exception 'Lane has no enabled models: %', p_lane using errcode = 'P0002';
  end if;
  return v_out;
end;
$function$;
