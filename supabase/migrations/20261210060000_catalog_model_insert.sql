-- 20261210060000_catalog_model_insert.sql
--
-- NOT APPLIED. Branch only, part of the batch.
--
-- The admin "add provider" path is broken against the live schema, and the owner's
-- third order depends on it: when he adds a key the system places it and tells him. A
-- door that does not open cannot have placement bolted beside it.
--
-- What sync-models does today that the live table refuses, checked against the project:
--   * it writes columns ai_models does not have: description, input_price,
--     output_price, fallback_eligible;
--   * it inserts without an id, and ai_models.id has no default;
--   * it upserts with onConflict provider_id,model_identifier, and no unique index
--     exists on those two columns.
--
-- So the insert moves into the database, where the id and the conflict rule are one
-- statement and cannot drift from the schema again. Rows arrive inert: disabled, no
-- task roles, routing group disabled, so discovery never routes traffic by itself.
--
-- Rollback in the footer.

begin;

create unique index if not exists ai_models_provider_identifier_key
  on public.ai_models (provider_id, model_identifier)
  where provider_id is not null;

create or replace function public.suly_service_insert_catalog_models(
  p_provider_id integer,
  p_identifiers text[]
)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_identifier text;
  v_next integer;
  v_created integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_provider_id is null or p_identifiers is null then
    return 0;
  end if;

  foreach v_identifier in array p_identifiers loop
    continue when v_identifier is null or length(btrim(v_identifier)) = 0;
    continue when exists (
      select 1 from public.ai_models m
      where m.provider_id = p_provider_id and m.model_identifier = v_identifier
    );

    select coalesce(max(m.id), 0) + 1 into v_next from public.ai_models m;

    insert into public.ai_models (
      id, name, provider_id, model_identifier, enabled, priority, routing_group,
      allowed_tiers, capabilities_json, allowed_modes, task_roles, context_window,
      response_timeout_ms, restriction_failure_threshold, restriction_window_minutes
    ) values (
      v_next,
      v_identifier,
      p_provider_id,
      v_identifier,
      false,
      50,
      'disabled',
      array['max'],
      jsonb_build_object(
        'chat', v_identifier !~* '(whisper|prompt-guard|orpheus|embed|tts|rerank|moderation|lyria|video|image|speech)',
        'catalog_discovered', true
      ),
      array[]::text[],
      array[]::text[],
      32768,
      20000,
      3,
      60
    );
    v_created := v_created + 1;
  end loop;

  return v_created;
end;
$$;

revoke all on function public.suly_service_insert_catalog_models(integer, text[]) from public;
grant execute on function public.suly_service_insert_catalog_models(integer, text[]) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_service_insert_catalog_models(integer, text[]);
--   drop index if exists public.ai_models_provider_identifier_key;
-- commit;
