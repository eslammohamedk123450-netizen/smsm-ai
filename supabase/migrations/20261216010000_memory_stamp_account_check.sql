-- A second lock on the memory functions: the account has to exist.
--
-- Found on 16 Dec by the deploy lane: suly_memory_stamp, suly_memory_settle and suly_memory_stamp_drop
-- are SECURITY DEFINER and took any p_user_id from anyone holding the anon key. Revoking PUBLIC closes
-- the door to the anon key; this closes the other half, because a caller that does get through - the
-- service role, a future grant, a mistake - must still not be able to write a row for an account that
-- does not exist. Memory is the wrong table to have one lock on.
--
-- Every function now checks the account before it touches a row, and raises rather than returning
-- quietly: a caller writing for a phantom account has a bug, and a silent null hides it.

begin;

create or replace function public.suly_memory_stamp(
  p_user_id uuid,
  p_content text,
  p_source_ref text,
  p_surface text default null,
  p_importance integer default 1
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_key text;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'a stamp needs an account' using errcode = '22023';
  end if;
  -- The second lock: no row for an account that does not exist, whoever is calling.
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'no such account: %', p_user_id using errcode = '22023';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;
  if nullif(btrim(coalesce(p_source_ref, '')), '') is null then
    raise exception 'a stamp needs a source: name the turn it came from' using errcode = '22023';
  end if;

  v_key := 'stamp-' || md5(p_user_id::text || '|' || btrim(p_source_ref) || '|' || v_content);

  select id into v_id
    from public.agent_memories
   where user_id = p_user_id and memory_key = v_key
   limit 1;

  if v_id is not null then
    update public.agent_memories set content = v_content, updated_at = now() where id = v_id;
    return v_id;
  end if;

  insert into public.agent_memories (
    user_id, memory_key, content, kind, surface, source_ref, importance, scope, loads_into_context
  )
  values (
    p_user_id, v_key, v_content, 'note', nullif(btrim(coalesce(p_surface, '')), ''), btrim(p_source_ref),
    greatest(1, least(5, coalesce(p_importance, 1))), 'person', false
  )
  returning id into v_id;

  return v_id;
end;
$function$;

create or replace function public.suly_memory_settle(
  p_user_id uuid,
  p_stamp_id uuid,
  p_content text,
  p_memory_key text,
  p_kind text default 'fact',
  p_importance integer default 3
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_key text := btrim(coalesce(p_memory_key, ''));
  v_kind text;
  v_existing uuid;
  v_updated uuid;
begin
  if p_user_id is null or p_stamp_id is null then
    raise exception 'settling needs an account and a stamp' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'no such account: %', p_user_id using errcode = '22023';
  end if;
  if char_length(v_content) < 3 or char_length(v_key) < 2 then
    return null;
  end if;
  if not exists (
    select 1 from public.agent_memories
     where id = p_stamp_id and user_id = p_user_id and memory_key like 'stamp-%'
  ) then
    return null;
  end if;

  v_kind := case when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind else 'fact' end;

  select id into v_existing
    from public.agent_memories
   where user_id = p_user_id and memory_key = v_key and id <> p_stamp_id
   limit 1;

  if v_existing is not null then
    update public.agent_memories
       set content = v_content,
           kind = v_kind,
           importance = greatest(1, least(5, coalesce(p_importance, 3))),
           loads_into_context = true,
           updated_at = now()
     where id = v_existing and user_id = p_user_id;
    delete from public.agent_memories where id = p_stamp_id and user_id = p_user_id;
    return v_existing;
  end if;

  update public.agent_memories
     set memory_key = v_key,
         content = v_content,
         kind = v_kind,
         importance = greatest(1, least(5, coalesce(p_importance, 3))),
         loads_into_context = true,
         updated_at = now()
   where id = p_stamp_id and user_id = p_user_id
   returning id into v_updated;

  return v_updated;
end;
$function$;

create or replace function public.suly_memory_stamp_drop(p_user_id uuid, p_stamp_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_deleted integer;
begin
  if p_user_id is null or p_stamp_id is null then
    raise exception 'dropping a stamp needs an account and a stamp' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'no such account: %', p_user_id using errcode = '22023';
  end if;
  delete from public.agent_memories
   where id = p_stamp_id and user_id = p_user_id and memory_key like 'stamp-%';
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$function$;


-- The other half of the door, and the half the header promised.
--
-- The account check above stops a phantom account: no row for a user id that does not exist. It does
-- nothing about the real one. A new function in Postgres is created with EXECUTE granted to PUBLIC,
-- and `create or replace` keeps whatever ACLs the function already had - so either way these three
-- are callable with the anon key the moment this migration runs, and anyone holding that key could
-- call suly_memory_stamp with his user id and write a row into his memory.
--
-- Revoked from every role that is not the service role, by exact signature: a revoke written against
-- the wrong signature does not fail, it silently does nothing, and that is how the same hole stayed
-- open on the task functions until 01:20 tonight. The catalogue read that proves it took is in the
-- report, not here: proacl for these three, before and after.
revoke all on function public.suly_memory_stamp(uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.suly_memory_settle(uuid, uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.suly_memory_stamp_drop(uuid, uuid) from public, anon, authenticated;

grant execute on function public.suly_memory_stamp(uuid, text, text, text, integer) to service_role;
grant execute on function public.suly_memory_settle(uuid, uuid, text, text, text, integer) to service_role;
grant execute on function public.suly_memory_stamp_drop(uuid, uuid) to service_role;

commit;
