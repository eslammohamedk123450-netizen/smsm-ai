-- Rollback for 20261215120000_revoke_provider_key_advance.
--
-- Restores the state this migration removed: EXECUTE granted to PUBLIC on the two functions, which is
-- what anon and authenticated were reaching.
--
-- Only for undoing the change on a deploy that has to be reverted. Running this reopens a write path
-- that an unauthenticated caller can use, so it needs the same decision as the change itself.

begin;

do $restore$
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
      raise notice '% is not present here; nothing to restore', t;
      continue;
    end if;

    execute format('grant execute on function %s to public', fn);

    if not has_function_privilege('anon', fn, 'execute') then
      raise exception 'restore did not take: anon still cannot execute %', fn;
    end if;
  end loop;
end;
$restore$;

commit;
