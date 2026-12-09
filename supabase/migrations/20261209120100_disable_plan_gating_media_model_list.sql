-- Plans, credits and limits are disabled while the product is being built.
--
-- The public image-model list used to hide every model the caller's
-- subscription tier did not reach, and to hide models that had no enabled
-- credit price. Both conditions are product gating, so the list now returns
-- every active image model. Pricing tables and rows are untouched; the tier
-- filter can come back with the pricing model.

begin;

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
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
  select model.id, model.display_name, model.supported_qualities, model.is_default,
    coalesce(jsonb_agg(jsonb_build_object(
      'quality', price.quality, 'price_credits', price.price_credits, 'resolution', price.resolution
    ) order by price.quality) filter (where price.id is not null), '[]'::jsonb) as prices
  from public.suly_media_generation_models model
  left join public.suly_media_generation_prices price
    on price.generation_model_id = model.id and price.enabled = true
  where model.service_type = 'image' and model.is_active = true
  group by model.id, model.display_name, model.supported_qualities, model.is_default
  order by model.is_default desc, model.display_name;
end;
$$;

revoke all on function public.suly_list_public_image_models() from public, anon;
grant execute on function public.suly_list_public_image_models() to authenticated;

commit;
