-- The status read the edge function can actually make.
--
-- supabase-connect calls the database as the service role, where auth.uid() is null. The zero-argument
-- suly_supabase_connection_status() resolves the person from auth.uid(), so every status call raised
-- 42501 'authentication required', the function answered {ok:false,reason:"unavailable"}, and the
-- connections page drew the Supabase row as "we could not ask" instead of "not connected".
-- github-connect already does it this way: the caller's id is proved by the session and passed in.
create or replace function public.suly_supabase_connection_status(p_user_id uuid)
returns table(connected boolean, scope text, project_refs jsonb, connected_at timestamp with time zone)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
  -- coalesce, not a bare comparison: with no JWT the role claim is null, and null <> 'service_role'
  -- is null, which is not true, so a bare check lets that caller straight through.
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  return query
    select true, c.scope, c.project_refs, c.created_at
    from public.supabase_connections c
    where c.user_id = p_user_id and c.status = 'active';
  if not found then
    return query select false, null::text, null::jsonb, null::timestamptz;
  end if;
end;
$function$;

revoke all on function public.suly_supabase_connection_status(uuid) from public;
grant execute on function public.suly_supabase_connection_status(uuid) to service_role;
