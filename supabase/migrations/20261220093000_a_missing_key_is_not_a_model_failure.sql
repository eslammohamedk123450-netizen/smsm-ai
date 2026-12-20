-- supabase/migrations/20261220093000_a_missing_key_is_not_a_model_failure.sql
--
-- The second half of the 17-18 Dec restriction defect.
--
-- suly_record_model_probe counts every 'error' run toward the three-strike auto-restriction. It
-- already exempted 'probe_timeout' - "our probe's own cap cut a model that was still working" -
-- but not the errors that mean the probe could not form a request at all:
--
--   credential_unavailable  no key could be resolved for this provider/model
--   provider_url_invalid    the provider's base_url is unusable
--
-- Neither is a fact about the model. On 18 Dec at 09:00 one probe run recorded
-- credential_unavailable against 13 models and restricted all 13 in the same second, because the
-- probe resolved keys through ai_providers.api_key_vault_id (NULL for rotation-backed providers)
-- while the router resolved them through ai_provider_keys. The code fix is in model-health-check
-- (getModelKey now asks suly_service_get_active_provider_key, the router's own RPC). This migration
-- makes the recorder refuse to turn a credential fact into a model verdict, so the next time a key
-- path breaks the damage is a logged run, not a quarantine.
--
-- What stays exactly as it was: a model that answers three consecutive probes with a real provider
-- error, an empty body, or a malformed reply is still restricted. That is the rule doing its job.
--
-- The function body is ~200 lines and only one condition and one comment sentence change, so this
-- rewrites those in the live definition instead of copying the body and drifting from it. It fails
-- loudly if the expected text is not there, and does nothing if it is already applied.

begin;

do $$
declare
  v_def text;
  v_target constant text := $t$left(coalesce(btrim(p_error_code), ''), 40) = 'probe_timeout'$t$;
  v_replacement constant text := $r$left(coalesce(btrim(p_error_code), ''), 40) in ('probe_timeout', 'credential_unavailable', 'provider_url_invalid')$r$;
begin
  v_def := pg_get_functiondef(
    'public.suly_record_model_probe(integer,integer,text,text,text,text,integer,text,text)'::regprocedure
  );

  if position('credential_unavailable' in v_def) > 0 then
    raise notice 'suly_record_model_probe already exempts credential_unavailable';
    return;
  end if;

  if position(v_target in v_def) = 0 then
    raise exception 'suly_record_model_probe does not contain the expected comparison (%); refusing to guess', v_target;
  end if;

  v_def := replace(v_def, v_target, v_replacement);

  -- The comment above that branch described only the timeout case; say what the branch now means.
  if position($c$Our probe''s own cap cut a model that was still working.$c$ in v_def) > 0 then
    v_def := replace(
      v_def,
      $c$Our probe''s own cap cut a model that was still working.$c$,
      $c$Our probe''s own cap cut a model that was still working, or we could not resolve a credential, or the provider URL is unusable.$c$
    );
  end if;

  execute v_def;
end;
$$;

commit;

-- After this lands, the check that matters is one scheduled probe run:
--
--   select error_code, count(*)
--     from public.ai_model_probe_logs
--    where checked_at > now() - interval '30 minutes'
--    group by 1 order by 2 desc;
--
--   select count(*) from public.ai_model_health where auto_restricted;
--
-- Expected: credential_unavailable 0 (the probe now resolves the router's key), and
-- auto_restricted 0. Any restriction left after the run is a model that failed a real probe.
