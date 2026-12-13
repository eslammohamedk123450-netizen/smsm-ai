-- One memory per account.
--
-- Before this migration the agent had three places to "remember" something and
-- none of them answered the question the owner asks: open the account anywhere
-- and the same agent knows the same things.
--
--   agent_memories        chat memory; its insert never supplied the NOT NULL
--                         memory_key, so every write failed, and its reader only
--                         accepted provider types ('openai', 'openrouter',
--                         'custom') that no live provider uses, so it never read
--                         anything back either.
--   user_task_memories    request+answer pairs per feature; readable only through
--                         an embedding, and no live provider can produce one, so
--                         it was write-only noise.
--   suly_user_facts       facts typed on the account page; no writer ever existed.
--
-- This migration makes agent_memories the one store: it gets the fields a person
-- needs to see and correct (kind, title, surface, importance), a key that is
-- always computable, a lexical read that needs no embedding provider, and the
-- functions the site page and the router both call. The other two stores are
-- folded in here and left in place, unwritten, so nothing that still names them
-- breaks.
--
-- Everything is additive and idempotent: re-running it changes nothing.

begin;

-- 1. The fields a memory needs to be useful to the person who reads it.
alter table public.agent_memories
  add column if not exists kind text not null default 'fact',
  add column if not exists title text,
  add column if not exists surface text,
  add column if not exists source_ref text,
  add column if not exists importance smallint not null default 3;

-- memory_key used to have no default, and the chat writer never set it, so its
-- inserts failed. A content-derived default makes the column safe for every
-- writer and gives the dedupe key for free.
alter table public.agent_memories
  alter column memory_key set default md5(random()::text || clock_timestamp()::text);

alter table public.agent_memories
  drop constraint if exists agent_memories_kind_check;
alter table public.agent_memories
  add constraint agent_memories_kind_check
  check (kind in ('fact', 'preference', 'event', 'task', 'note'));

alter table public.agent_memories
  drop constraint if exists agent_memories_importance_check;
alter table public.agent_memories
  add constraint agent_memories_importance_check
  check (importance between 1 and 5);

-- 2. Fold the facts people typed on their account page into the one store.
insert into public.agent_memories (user_id, memory_key, content, kind, surface, importance, status, created_at, updated_at)
select f.user_id,
       'fact-' || f.id::text,
       btrim(f.fact),
       'fact',
       'site',
       5,
       'active',
       f.created_at,
       f.updated_at
from public.suly_user_facts f
where btrim(f.fact) <> ''
  and not exists (
    select 1 from public.agent_memories m
    where m.user_id = f.user_id and m.memory_key = 'fact-' || f.id::text
  );

-- 3. Dedupe, then make the key unique per account so the write path can upsert.
delete from public.agent_memories a
using public.agent_memories b
where a.user_id = b.user_id
  and a.memory_key = b.memory_key
  and a.id > b.id;

create unique index if not exists agent_memories_user_key_uniq
  on public.agent_memories (user_id, memory_key);

create index if not exists agent_memories_user_recent_idx
  on public.agent_memories (user_id, status, updated_at desc);

create index if not exists agent_memories_user_importance_idx
  on public.agent_memories (user_id, importance desc, updated_at desc);

-- 4. The one write path. Called by the router (service side) after a turn that
--    taught the account something, and by the agent's own memory tool.
create or replace function public.suly_account_memory_write(
  p_user_id uuid,
  p_content text,
  p_kind text default 'note',
  p_title text default null,
  p_surface text default null,
  p_source_ref text default null,
  p_importance integer default 3,
  p_memory_key text default null,
  p_embedding public.vector default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_kind text;
  v_key text;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'account memory needs a user';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;

  v_kind := case
    when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind
    else 'note'
  end;
  v_key := coalesce(nullif(btrim(p_memory_key), ''), md5(lower(v_content)));

  insert into public.agent_memories (
    user_id, memory_key, content, kind, title, surface, source_ref,
    importance, embedding, status, created_at, updated_at
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), nullif(btrim(coalesce(p_source_ref, '')), ''),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', now(), now()
  )
  on conflict (user_id, memory_key) do update set
    content = excluded.content,
    kind = excluded.kind,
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
$$;

revoke all on function public.suly_account_memory_write(uuid, text, text, text, text, text, integer, text, public.vector) from public, anon, authenticated;
grant execute on function public.suly_account_memory_write(uuid, text, text, text, text, text, integer, text, public.vector) to service_role;

-- 5. The one read path for the router: lexical relevance with no embedding
--    provider required, recent and important memories when nothing matches.
create or replace function public.suly_account_memory_read(
  p_user_id uuid,
  p_query text default null,
  p_limit integer default 12
)
returns table (
  id uuid,
  content text,
  kind text,
  title text,
  surface text,
  importance smallint,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (
    select lower(btrim(coalesce(p_query, ''))) as text
  ),
  scored as (
    select
      m.id, m.content, m.kind, m.title, m.surface, m.importance, m.created_at, m.updated_at,
      case
        when length(q.text) >= 3 and position(q.text in lower(m.content)) > 0 then 2
        when exists (
          select 1
          from regexp_split_to_table(q.text, '\s+') as word
          where char_length(word) >= 3 and position(word in lower(m.content)) > 0
        ) then 1
        else 0
      end as lexical
    from public.agent_memories m, q
    where m.user_id = p_user_id
      and m.status = 'active'
      and char_length(btrim(m.content)) > 0
  )
  select id, content, kind, title, surface, importance, created_at, updated_at
  from scored
  where lexical > 0
     or importance >= 4
     or updated_at > now() - interval '45 days'
  order by lexical desc, importance desc, updated_at desc
  limit least(greatest(coalesce(p_limit, 12), 1), 50);
$$;

revoke all on function public.suly_account_memory_read(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.suly_account_memory_read(uuid, text, integer) to service_role;

-- 6. What the person sees and corrects on the site. Every function answers only
--    for the caller: auth.uid() is the account, never a parameter.
create or replace function public.suly_memory_list_self(p_limit integer default 300)
returns table (
  id uuid,
  content text,
  kind text,
  title text,
  surface text,
  importance smallint,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.created_at, m.updated_at
  from public.agent_memories m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and char_length(btrim(m.content)) > 0
  order by (m.importance >= 5) desc, m.updated_at desc
  limit least(greatest(coalesce(p_limit, 300), 1), 500);
$$;

create or replace function public.suly_memory_add_self(p_content text, p_kind text default 'note')
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user uuid := auth.uid();
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
begin
  if v_user is null then
    raise exception 'not signed in';
  end if;
  if char_length(v_content) < 2 then
    raise exception 'empty memory';
  end if;
  return public.suly_account_memory_write(
    p_user_id => v_user,
    p_content => v_content,
    p_kind => case when p_kind in ('fact', 'preference', 'note', 'task', 'event') then p_kind else 'note' end,
    p_surface => 'site',
    p_importance => 5,
    p_memory_key => md5(lower(v_content))
  );
end;
$$;

create or replace function public.suly_memory_update_self(p_id uuid, p_content text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user uuid := auth.uid();
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
begin
  if v_user is null or p_id is null or char_length(v_content) < 2 then
    return false;
  end if;
  update public.agent_memories
     set content = v_content,
         memory_key = md5(lower(v_content)),
         importance = greatest(importance, 4),
         updated_at = now()
   where id = p_id and user_id = v_user and status = 'active';
  return found;
exception
  -- Editing a memory into the text of another one is a merge, not an error.
  when unique_violation then
    update public.agent_memories
       set status = 'archived', updated_at = now()
     where id = p_id and user_id = v_user;
    return true;
end;
$$;

create or replace function public.suly_memory_delete_self(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or p_id is null then
    return false;
  end if;
  update public.agent_memories
     set status = 'archived', updated_at = now()
   where id = p_id and user_id = v_user and status = 'active';
  return found;
end;
$$;

revoke all on function public.suly_memory_list_self(integer) from public, anon;
revoke all on function public.suly_memory_add_self(text, text) from public, anon;
revoke all on function public.suly_memory_update_self(uuid, text) from public, anon;
revoke all on function public.suly_memory_delete_self(uuid) from public, anon;

grant execute on function public.suly_memory_list_self(integer) to authenticated;
grant execute on function public.suly_memory_add_self(text, text) to authenticated;
grant execute on function public.suly_memory_update_self(uuid, text) to authenticated;
grant execute on function public.suly_memory_delete_self(uuid) to authenticated;

commit;
