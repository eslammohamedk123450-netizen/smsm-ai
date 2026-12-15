-- The stamp's conflict clause had no constraint to lean on.
--
-- Measured on the live build at 22:45 (telegram-webhook v122 / site-chat v35, sha 2d89830): every
-- stamp failed with 42P10, «there is no unique or exclusion constraint matching the ON CONFLICT
-- specification», because `agent_memories` has no unique key on (user_id, memory_key). The reply then
-- carried the failure rule on every turn and told him the thing he had just said was not saved -
-- while the judgement went on to write the row. The opposite of the lie this work exists to remove.
--
-- The stamp is written by hand now: look for the turn's row, update it if it is there, insert it if
-- it is not. No constraint is assumed, and none is added: adding one to a table that already carries
-- duplicates would fail the deploy instead of fixing the stamp.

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

  select id into v_id
    from public.agent_memories
   where user_id = p_user_id and memory_key = v_key
   limit 1;

  if v_id is not null then
    update public.agent_memories
       set content = v_content, updated_at = now()
     where id = v_id;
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

commit;
