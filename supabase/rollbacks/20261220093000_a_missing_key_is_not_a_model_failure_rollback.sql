-- Rollback for 20261220093000_a_missing_key_is_not_a_model_failure.sql: put the exemption list back
-- to the one code it had before, so a credential that cannot be resolved counts toward the three-strike
-- restriction again.
--
-- This one is a re-narrowing, and it is the half of the pair that is safe to run on its own: it changes
-- no table and drops nothing. Run it and the next probe that cannot form a request will restrict models
-- the way it did on 18 Dec, which is the state the migration was written to end.
--
-- Same technique as the migration, in the other direction: read the live definition, replace the widened
-- list with the original, fail loudly when the expected text is not there, and do nothing when the
-- rollback is already applied. A function body copied into a rollback file drifts; this cannot.

begin;

do $$
declare
  v_def text;
  v_widened constant text := $t$left(coalesce(btrim(p_error_code), ''), 40) in ('probe_timeout', 'credential_unavailable', 'provider_url_invalid')$t$;
  v_original constant text := $r$left(coalesce(btrim(p_error_code), ''), 40) = 'probe_timeout'$r$;
begin
  v_def := pg_get_functiondef(
    'public.suly_record_model_probe(integer,integer,text,text,text,text,integer,text,text)'::regprocedure
  );

  if position('credential_unavailable' in v_def) = 0 then
    raise notice 'suly_record_model_probe does not exempt credential_unavailable: the rollback is already applied';
    return;
  end if;

  if position(v_widened in v_def) = 0 then
    raise exception 'suly_record_model_probe does not contain the widened list (%); refusing to guess', v_widened;
  end if;

  v_def := replace(v_def, v_widened, v_original);

  if position($c$Our probe''s own cap cut a model that was still working, or we could not resolve a credential, or the provider URL is unusable.$c$ in v_def) > 0 then
    v_def := replace(
      v_def,
      $c$Our probe''s own cap cut a model that was still working, or we could not resolve a credential, or the provider URL is unusable.$c$,
      $c$Our probe''s own cap cut a model that was still working.$c$
    );
  end if;

  execute v_def;
end;
$$;

commit;
