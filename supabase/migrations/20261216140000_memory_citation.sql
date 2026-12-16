-- The row keeps a reference to the sentence it was built from, and that reference is checked against
-- the message itself before it is stored.
--
-- The proactive lane's review of the citation column, 16 Dec, and this migration is written to it:
--
--   1. The citation is a reference that can be looked at: the id of the message it came from plus an
--      excerpt that was verified on that message, on this account. It is NOT a second copy of the
--      message - when the whole message would be the excerpt, the excerpt is not stored at all,
--      because the id already names it - and it is NOT a transcript record: the transcription
--      envelope is machinery in front of his words, and a citation that starts with it is dropped.
--      A quote the model generated is not evidence: suly_memory_citation looks the excerpt up inside
--      the message before it returns it, so a paraphrase cannot become a citation.
--   2. No backfill. Every row written before this migration keeps a null citation, and that is the
--      honest state: its source is not known, and inventing one would be worse than a blank.
--   3. A source belonging to another account can never be read through this path. The lookup compares
--      the message's owner with the account being written to, and returns nothing when they differ,
--      so a citation cannot be aimed at someone else's message even by a caller that tries.
--
-- Both columns are nullable and there is no default. A row with no citation is a row from before this
-- change or a turn whose message id was not known; neither is an error, and neither is guessed at.
--
-- Rollback: drop the two columns (the foreign key goes with them) and re-create the two writers from
-- 20261216010000_memory_stamp_account_check.sql (settle) and 20261215160000_memory_fact_key.sql
-- (write). Their bodies are unchanged here except for the citation, and both grants are restored below
-- in the same shape they had.

alter table public.agent_memories add column if not exists source_message_id uuid;
alter table public.agent_memories add column if not exists source_excerpt text;

comment on column public.agent_memories.source_message_id is
  'The message this fact was read from. Null for rows written before citations existed, and for a turn whose message id was unknown - never guessed.';
comment on column public.agent_memories.source_excerpt is
  'The words inside source_message_id that this fact was read from, verified against that message. Null when the whole message was the source, or when nothing could be verified.';

-- A memory must never be the reason his message cannot be deleted: when the message goes, the
-- citation goes with it and the row stays.
alter table public.agent_memories drop constraint if exists agent_memories_source_message_fk;
alter table public.agent_memories add constraint agent_memories_source_message_fk
  foreign key (source_message_id) references public.suly_messages(id) on delete set null;

-- One verification, in one place, so both writers cite the same way.
--
-- Returns the id and the excerpt when the message exists, belongs to this account, and really contains
-- the excerpt; returns nothing otherwise. It never raises: a write that cannot be cited is a write
-- without a citation, not a lost memory.
create or replace function public.suly_memory_citation(
  p_user_id uuid,
  p_message_id uuid,
  p_excerpt text,
  out message_id uuid,
  out excerpt text
)
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_owner uuid;
  v_message text;
  v_excerpt text := btrim(coalesce(p_excerpt, ''));
begin
  if p_user_id is null or p_message_id is null then
    return;
  end if;
  select m.user_id, m.content into v_owner, v_message
    from public.suly_messages m
   where m.id = p_message_id;
  -- The message is not there, or it is not this account's: not a source.
  if v_owner is null or v_owner <> p_user_id then
    return;
  end if;
  message_id := p_message_id;
  if v_excerpt = '' then
    return;
  end if;
  -- A locator inside the message, not a copy of it: two characters at least, four hundred at most,
  -- present in the message word for word, and never the whole message. The transcription envelope is
  -- machinery and is never the excerpt.
  if char_length(v_excerpt) >= 2
     and char_length(v_excerpt) <= 400
     and position(v_excerpt in coalesce(v_message, '')) > 0
     and v_excerpt <> btrim(coalesce(v_message, ''))
     and v_excerpt not like '[رسالة صوتية%'
  then
    excerpt := v_excerpt;
  end if;
  return;
end;
$fn$;

revoke all on function public.suly_memory_citation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.suly_memory_citation(uuid, uuid, text) to service_role;

-- The writer. The body is the live one from 20261215160000_memory_fact_key.sql, with the two citation
-- parameters appended so every existing positional call still means what it meant, and the citation
-- resolved through the check above before it is stored.
--
-- The old signature is dropped rather than overloaded: `create or replace` with a different argument
-- list makes a SECOND function, and two writers that differ by their defaults is a call that resolves
-- to whichever PostgREST prefers. One writer, one signature.
drop function if exists public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text
);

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
  p_feature text DEFAULT NULL::text,
  p_source_message_id uuid DEFAULT NULL::uuid,
  p_source_excerpt text DEFAULT NULL::text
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
  v_message_id uuid;
  v_excerpt text;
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

  select c.message_id, c.excerpt into v_message_id, v_excerpt
    from public.suly_memory_citation(p_user_id, p_source_message_id, p_source_excerpt) c;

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
    importance, embedding, status, scope, feature, created_at, updated_at,
    source_message_id, source_excerpt
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), btrim(p_source_ref),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', v_scope, v_feature, now(), now(),
    v_message_id, v_excerpt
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
    -- A new citation replaces the old one; a write with no citation leaves the one already there.
    source_message_id = coalesce(excluded.source_message_id, public.agent_memories.source_message_id),
    source_excerpt = coalesce(excluded.source_excerpt, public.agent_memories.source_excerpt),
    status = 'active',
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text, uuid, text
) from public, anon;
grant execute on function public.suly_memory_write(
  uuid, text, text, text, text, text, integer, text, vector, text, text, uuid, text
) to service_role;

-- The settle path, same citation, so the row a turn wrote before it answered carries its source too.
drop function if exists public.suly_memory_settle(uuid, uuid, text, text, text, integer);

create or replace function public.suly_memory_settle(
  p_user_id uuid,
  p_stamp_id uuid,
  p_content text,
  p_memory_key text,
  p_kind text default 'fact',
  p_importance integer default 3,
  p_source_message_id uuid default null,
  p_source_excerpt text default null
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
  v_message_id uuid;
  v_excerpt text;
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

  select c.message_id, c.excerpt into v_message_id, v_excerpt
    from public.suly_memory_citation(p_user_id, p_source_message_id, p_source_excerpt) c;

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
           source_message_id = coalesce(v_message_id, public.agent_memories.source_message_id),
           source_excerpt = coalesce(v_excerpt, public.agent_memories.source_excerpt),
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
         source_message_id = coalesce(v_message_id, public.agent_memories.source_message_id),
         source_excerpt = coalesce(v_excerpt, public.agent_memories.source_excerpt),
         updated_at = now()
   where id = p_stamp_id and user_id = p_user_id
   returning id into v_updated;

  return v_updated;
end;
$function$;

revoke all on function public.suly_memory_settle(uuid, uuid, text, text, text, integer, uuid, text)
  from public, anon, authenticated;
grant execute on function public.suly_memory_settle(uuid, uuid, text, text, text, integer, uuid, text)
  to service_role;
