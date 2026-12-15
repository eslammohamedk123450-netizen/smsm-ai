-- Rollback for 20261215160000_memory_fact_key.
--
-- It reads public.memory_rekey_archive, which is the set the migration itself named, so nothing here
-- depends on remembering what the store looked like: every row it moves back is a row the migration
-- recorded. The archive table is left in place afterwards - it is the record of what happened, and a
-- rollback that deletes its own trail cannot be checked.
--
-- Order matters:
--   1. restore the keys and statuses first, while the partial index still covers only active rows;
--   2. drop the partial index and put the original constraint back;
--   3. restore the write path without the conflict predicate, because a full unique constraint cannot
--      be inferred by a statement that carries one (42P10) - the same failure the migration fixed in
--      the other direction;
--   4. drop the key function.

begin;

-- 1. Every row this migration moved goes back to the key and status it had.
update public.agent_memories m
set memory_key = a.previous_key,
    status = a.previous_status
from (
  select distinct on (memory_id) memory_id, previous_key, previous_status
  from public.memory_rekey_archive
  where migration = '20261215160000'
  order by memory_id, id desc
) a
where a.memory_id = m.id;

-- 1b. Rows written after the migration carry a signature key, and the CHECK this rollback puts back
--     cannot hold one. They get the key the old writer would have given them, before the constraint
--     that guards the shape comes back.
update public.agent_memories
set memory_key = md5(lower(content))
where memory_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$';

-- 2. The index the migration created, and the two unique objects it replaced - by their live names,
--    because the database has to come back the way it left: a constraint and a separate index, both
--    on (user_id, memory_key), both with no WHERE clause.
drop index if exists public.agent_memories_active_user_key_uniq;

alter table public.agent_memories drop constraint if exists agent_memories_user_key_unique;
alter table public.agent_memories
  add constraint agent_memories_user_key_unique unique (user_id, memory_key);
create unique index if not exists agent_memories_user_key_uniq
  on public.agent_memories (user_id, memory_key);

-- The key CHECK as it was, verbatim from the live table.
alter table public.agent_memories drop constraint if exists agent_memories_key_check;
alter table public.agent_memories
  add constraint agent_memories_key_check
  check (memory_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$');

-- 3. The write path as it was before this migration (body from 20261215140000, unchanged).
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
  on conflict (user_id, memory_key) do update set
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

-- 4. The function this migration added.
drop function if exists public.suly_memory_fact_key(text);

commit;
