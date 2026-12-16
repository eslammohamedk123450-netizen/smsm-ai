-- Rollback for 20261216140000_memory_citation.
--
-- Puts the two writers back exactly as they were and drops the citation columns, the foreign key and
-- the lookup with them. The two function bodies below are copied verbatim from the migrations that
-- defined them before this one (20261215160000_memory_fact_key.sql for the writer,
-- 20261216010000_memory_stamp_account_check.sql for the settle path), because a rollback that leaves a
-- writer missing is a rollback that stops memory being written at all.
--
-- Running this loses every citation that was stored. The facts stay; what is lost is the record of
-- which message each one came from.

begin;

drop function if exists public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text, uuid, text
);
drop function if exists public.suly_memory_settle(uuid, uuid, text, text, text, integer, uuid, text);
drop function if exists public.suly_memory_citation(uuid, uuid, text);

alter table public.agent_memories drop constraint if exists agent_memories_source_message_fk;
alter table public.agent_memories drop column if exists source_excerpt;
alter table public.agent_memories drop column if exists source_message_id;

create or replace function public.suly_memory_write(
  p_user_id uuid,
  p_content text,
  p_kind text DEFAULT 'note'::text,
  p_title text DEFAULT NULL::text,
  p_surface text DEFAULT NULL::text,
  p_source_ref text DEFAULT NULL::text,
  p_importance integer DEFAULT 3,
  p_memory_key text DEFAULT NULL::text,
  p_embedding vector DEFAULT NULL::vector,
  p_scope text DEFAULT 'person'::text,
  p_feature text DEFAULT NULL::text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_kind text;
  v_scope text;
  v_feature text;
  v_key text;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'account memory needs a user';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;
  -- The guard. Refused here rather than filtered at the read, and refused loudly: a caller that
  -- forgets its source gets an error it can see, not a row nobody can trace.
  if nullif(btrim(coalesce(p_source_ref, '')), '') is null then
    raise exception 'account memory needs a source: name the turn or the note this came from'
      using errcode = '22023';
  end if;

  v_kind := case
    when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind
    else 'note'
  end;
  v_scope := case
    when p_scope in ('person', 'conversation') then p_scope
    else 'person'
  end;
  -- A feature name that is not a slug is dropped rather than stored: an unreadable tag would load
  -- in no turn at all, which is worse than an untagged memory that always loads.
  v_feature := case
    when p_feature is null then null
    when btrim(p_feature) ~ '^[a-z0-9_]{2,40}$' then btrim(p_feature)
    else null
  end;
  v_key := coalesce(nullif(btrim(p_memory_key), ''), md5(lower(v_content)));

  insert into public.agent_memories (
    user_id, memory_key, content, kind, title, surface, source_ref,
    importance, embedding, status, scope, feature, created_at, updated_at
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), btrim(p_source_ref),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', v_scope, v_feature, now(), now()
  )
  on conflict (user_id, memory_key) where status = 'active' do update set
    content = excluded.content,
    kind = excluded.kind,
    scope = excluded.scope,
    feature = excluded.feature,
    title = coalesce(excluded.title, public.agent_memories.title),
    surface = coalesce(excluded.surface, public.agent_memories.surface),
    source_ref = coalesce(excluded.source_ref, public.agent_memories.source_ref),
    importance = greatest(public.agent_memories.importance, excluded.importance),
    embedding = coalesce(excluded.embedding, public.agent_memories.embedding),
    status = 'active',
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text
) from public, anon;
grant execute on function public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text
) to service_role;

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

revoke all on function public.suly_memory_settle(uuid, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.suly_memory_settle(uuid, uuid, text, text, text, integer)
  to service_role;

commit;
