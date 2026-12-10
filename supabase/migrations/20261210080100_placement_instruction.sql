-- 20261210080000_placement_instruction.sql
--
-- NOT APPLIED. Branch only, part of the batch.
--
-- The owner is adding one key for our own gateway at three in the morning, and it
-- carries one model, Nova, and only Nova. That must not depend on anyone remembering to
-- say the model name in a message later, so the instruction lives on the key row and the
-- placement reads it from there.
--
-- A key with an instruction is placed with exactly that model and nothing else: the
-- probe never runs, so the siblings it would have found are never measured, added or
-- enabled. A key without an instruction goes through the normal measured placement.
--
-- Rollback in the footer.

begin;

alter table public.ai_provider_keys
  add column if not exists placement_instruction jsonb;

comment on column public.ai_provider_keys.placement_instruction is
  'When set, this key is placed with exactly these model identifiers and nothing else. The probe does not run. Shape: {"models": ["nova"], "roles": ["chat","planner","worker"], "priority": 40, "note": "..."}';

create or replace function public.suly_service_placement_instruction(
  p_provider_id integer,
  p_key_label text
)
returns table(model_identifier text, roles text[], priority integer, note text)
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_instruction jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select k.placement_instruction into v_instruction
  from public.ai_provider_keys k
  where k.provider_id = p_provider_id and k.label = p_key_label;

  if v_instruction is null or jsonb_typeof(v_instruction -> 'models') <> 'array' then
    return;
  end if;

  return query
    select m.identifier,
           coalesce((select array_agg(r::text) from jsonb_array_elements_text(v_instruction -> 'roles') r), array['chat']::text[]),
           coalesce((v_instruction ->> 'priority')::integer, 40),
           v_instruction ->> 'note'
    from jsonb_array_elements_text(v_instruction -> 'models') as m(identifier)
    where length(btrim(m.identifier)) > 0;
end;
$$;

create or replace function public.suly_admin_set_placement_instruction(
  p_provider_id integer,
  p_key_label text,
  p_models text[],
  p_roles text[] default array['chat','planner','worker'],
  p_priority integer default 40,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if not public.suly_is_admin() then
    raise exception 'administrator rights are required' using errcode = '42501';
  end if;
  if p_models is null or array_length(p_models, 1) is null then
    raise exception 'at least one model identifier is required' using errcode = '22023';
  end if;

  update public.ai_provider_keys
     set placement_instruction = jsonb_build_object(
           'models', to_jsonb(p_models),
           'roles', to_jsonb(coalesce(p_roles, array['chat','planner','worker'])),
           'priority', coalesce(p_priority, 40),
           'note', p_note
         ),
         updated_at = now()
   where provider_id = p_provider_id and label = p_key_label;

  if not found then
    raise exception 'no key row with that label for this provider' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.suly_service_placement_instruction(integer, text) from public;
revoke all on function public.suly_admin_set_placement_instruction(integer, text, text[], text[], integer, text) from public;
grant execute on function public.suly_service_placement_instruction(integer, text) to service_role;
grant execute on function public.suly_admin_set_placement_instruction(integer, text, text[], text[], integer, text) to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_admin_set_placement_instruction(integer, text, text[], text[], integer, text);
--   drop function if exists public.suly_service_placement_instruction(integer, text);
--   alter table public.ai_provider_keys drop column if exists placement_instruction;
-- commit;
