-- The row that exists before the reply does.
--
-- Measured on 15 Dec: a turn whose account had nothing yet answered «هفتكر هنا» while the write was
-- still a judgement model call away, so the promise was a guess. The judgement cannot go on the
-- reply's path (two to five seconds), but an insert can: this migration is the insert.
--
-- Three functions, one row's life:
--
-- 1. `suly_memory_stamp` writes what he said, immediately, under a provisional key, and marks the
--    row `loads_into_context = false` so the block never shows a raw sentence as a fact.
-- 2. `suly_memory_settle` runs after the reply, when the judgement knows what the fact is. If the
--    fact is new it renames the row: real key, judged content, kind, importance, and it becomes
--    loadable. If the fact already has a row, the stamp is deleted and the existing row is updated
--    instead, which is how a duplicate never becomes permanent.
-- 3. `suly_memory_stamp_drop` deletes a stamp the judgement decided not to keep.
--
-- Every function checks that the row belongs to the account it was called for, and none of them
-- takes a user id it does not verify.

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
    raise exception 'a stamp needs an account';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;
  if nullif(btrim(coalesce(p_source_ref, '')), '') is null then
    raise exception 'a stamp needs a source: name the turn it came from'
      using errcode = '22023';
  end if;

  -- One key per turn, so a retried turn settles the row it already wrote instead of a second one.
  v_key := 'stamp-' || md5(p_user_id::text || '|' || btrim(p_source_ref) || '|' || v_content);

  insert into public.agent_memories as m (
    user_id, memory_key, content, kind, surface, source_ref, importance, scope, loads_into_context
  )
  values (
    p_user_id, v_key, v_content, 'note', nullif(btrim(coalesce(p_surface, '')), ''), btrim(p_source_ref),
    greatest(1, least(5, coalesce(p_importance, 1))), 'person', false
  )
  on conflict (user_id, memory_key) do update set content = excluded.content, updated_at = now()
  returning m.id into v_id;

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
    raise exception 'settling needs an account and a stamp';
  end if;
  if char_length(v_content) < 3 or char_length(v_key) < 2 then
    return null;
  end if;
  -- The stamp must be this account's, and it must still be a stamp.
  if not exists (
    select 1 from public.agent_memories
     where id = p_stamp_id and user_id = p_user_id and memory_key like 'stamp-%'
  ) then
    return null;
  end if;

  v_kind := case when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind else 'fact' end;

  -- A row for this fact already exists: keep that row, fold the stamp into it, and drop the stamp.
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

  -- Nothing there yet: the stamp becomes the fact, under the fact's own key.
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
    return false;
  end if;
  delete from public.agent_memories
   where id = p_stamp_id and user_id = p_user_id and memory_key like 'stamp-%';
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$function$;

commit;
