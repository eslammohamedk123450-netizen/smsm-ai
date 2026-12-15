-- A client role can no longer advance a provider key, or write a connector failure. Numbered 12:00 so
-- it runs before stage 1.
--
-- 1. public.suly_service_advance_provider_key_inner(p_key_id uuid, p_model_identifier text, p_reason text)
--    exists in the deployed database but not in this repository's migrations. It is SECURITY DEFINER, its
--    body contains no role check, and it is granted to PUBLIC. Its body writes:
--
--      update public.ai_provider_key_live   set key_id = ..., since = now(), reason_code = ...
--      insert into public.ai_provider_key_events (provider_id, from_key_id, to_key_id, model_identifier, ...)
--
--    Proved reachable without a login, in a transaction that was rolled back, as role anon:
--      ai_provider_key_events before=4682 after=4685, three rows returned
--    and identically as role authenticated. A caller holding only the public anon key can therefore move
--    a provider's live key pointer - steering every request for a model onto a key that may be exhausted
--    or disabled - and write rows into the switch log that the operations lane reads as its audit trail.
--    It returns no secret value: only model_identifier and key ids.
--
--    The engine does not need the grant. supabase/functions/ai-router/agent/provider_keys.ts calls the
--    outer public.suly_service_advance_provider_key, which is already service_role only and calls this
--    inner function as its owner. Revoking EXECUTE from client roles leaves that path untouched, because
--    the owner keeps EXECUTE.
--
-- 2. public.suly_record_connector_failure(p_fingerprint, p_toolkit, p_call, p_status, p_reason) is a
--    plain UPSERT into public.suly_connector_failures on caller-supplied values, SECURITY DEFINER, with
--    no role check, granted to PUBLIC. An unauthenticated caller can insert rows of their choosing,
--    inflate occurrences on existing ones, and clear resolved_at on any of them - the connector health
--    table the operations lane reads. It is called only from supabase/functions/ai-router (index.ts and
--    skills/gmail/family.ts), both of which run as service_role; nothing in the repository calls it from
--    a browser.
--
-- Both migrations assert the same two directions: the client roles lose EXECUTE, and service_role keeps
-- it. Anything the engine needs still works.
--
-- Rollback: supabase/rollbacks/20261215120000_revoke_provider_key_advance_rollback.sql

begin;

do $revoke$
declare
  targets text[] := array[
    'public.suly_service_advance_provider_key_inner(uuid, text, text)',
    'public.suly_record_connector_failure(text, text, text, integer, text)'
  ];
  fn regprocedure;
  t text;
begin
  foreach t in array targets loop
    fn := to_regprocedure(t);
    if fn is null then
      raise notice '% is not present here; nothing to revoke', t;
      continue;
    end if;

    execute format('revoke execute on function %s from public', fn);
    execute format('revoke execute on function %s from anon', fn);
    execute format('revoke execute on function %s from authenticated', fn);

    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'still executable by a client role after revoke: %', fn;
    end if;

    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'service_role lost execute on %, which would break the engine', fn;
    end if;

    raise notice 'revoked execute on % from public, anon, authenticated; service_role keeps it', fn;
  end loop;
end;
$revoke$;

commit;
