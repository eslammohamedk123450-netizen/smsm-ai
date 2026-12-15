-- One fact is one row: the store keyed a memory by a hash of its exact text, so «بحب القهوة السادة»
-- and «أنا بحب القهوة السادة» were two rows that both looked true. The key is the content words now.
--
-- It is written against the live table, read at 17:03 on 15 Dec, not against a guess:
--   * the unique constraint is agent_memories_user_key_unique, and there is a SECOND unique object on
--     the same columns, the index agent_memories_user_key_uniq. Neither has a WHERE clause, so a
--     partial index beside them replaces nothing: the migration drops both by those exact names, and
--     the rollback recreates both, with those names;
--   * memory_key carries a CHECK, agent_memories_key_check: memory_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'.
--     A key of «fact:السادة-القهوة-بحب» cannot be stored under it at all - not the colon, not the
--     Arabic. The check is replaced with the guard that still means something (two characters or more,
--     two hundred or fewer, no whitespace) and the rollback puts the original text back verbatim;
--   * datcollate and datctype are en_US.UTF-8, not the C the first proof ran under. The key is
--     produced by the same expression on both sides and was compared on the live database itself.
--
-- This migration does five things and changes nothing else:
--   1. adds public.suly_memory_fact_key(text), the same rule the write path uses in TypeScript
--      (lowercase, diacritics and punctuation out, words of three letters or more, scaffolding and
--      negation out, unique, sorted, joined with a dash, prefixed «fact:»);
--   2. replaces the unique constraint on (user_id, memory_key) with a partial unique index on the
--      same columns where status = 'active', so an archived row can hold the key of the row that
--      replaced it and the key itself needs no scope or kind in front of it;
--   3. re-keys the rows already in the store, so tomorrow's sentence lands on today's row instead of
--      beside it. Where two active rows collapse onto one key the newer one keeps the key and the
--      older is archived - never deleted - and every row this migration moves is named in
--      public.memory_rekey_archive, because a set that cannot be named afterwards cannot be rolled
--      back;
--   4. re-creates public.suly_memory_write with the partial index named as its conflict target. An
--      upsert on (user_id, memory_key) cannot infer a partial index unless the statement carries the
--      same predicate, so without this every memory write fails with 42P10 and the writer's catch
--      turns it into a silent no-op - the failure that once stopped memory being written at all;
--   5. leaves every row's updated_at alone, so an old fact does not start looking fresh.
--
-- Three things are deliberate and must stay deliberate:
--   * No character class whose meaning depends on the database. Under a C ctype [[:alnum:]] does not
--     match Arabic letters; a negated class would strip every Arabic word, every row would key to
--     'fact:', and step 3 would collapse an entire Arabic memory to one row per user. The punctuation
--     is an explicit list and the diacritics are an explicit range.
--   * No length cap on either side. The key is the whole signature in TypeScript and here alike; a cap
--     on one side only would make a long fact miss its own row, and a cap on both would collide two
--     facts that differ past the cut.
--   * No scope and no kind in the key. Two phrasings of one fact must land on one row even when the
--     classifier calls one a note and the other a fact; a merge that waits for the classifier to
--     agree with itself twice is not a merge. The partial index carries the difference instead.
--
-- The TypeScript and the SQL must produce the same string. They are checked against each other on the
-- live function, because a unit test in the tree cannot call Postgres.

create or replace function public.suly_memory_fact_key(p_content text)
returns text
language sql
immutable
as $fn$
  with cleaned as (
    select regexp_replace(
             regexp_replace(lower(coalesce(p_content, '')), '[ًٌٍَُِّْٰ]', '', 'g'),
             '[.,;:!?()\[\]{}<>"«»،؛؟''\-_/\\|@#$%^&*+=~`]', ' ', 'g'
           ) as t
  ),
  words as (
    select distinct w
    from cleaned, regexp_split_to_table(cleaned.t, '\s+') as w
    where char_length(w) >= 3
      and w not in (
        'انا', 'أنا', 'احنا', 'إحنا', 'ان', 'إن', 'انه', 'إنه', 'اللي', 'الي', 'ده', 'دي', 'دا',
        'يا', 'سولينا', 'بس', 'كمان', 'جدا', 'جداً', 'the', 'that', 'this', 'and',
        'مش', 'مو', 'لا', 'مابقاش', 'بقاش', 'not', 'dont', 'don''t', 'no'
      )
  )
  select 'fact:' || coalesce(
    (select string_agg(w, '-' order by w collate "C") from words),
    ''
  );
$fn$;

revoke all on function public.suly_memory_fact_key(text) from public, anon;
grant execute on function public.suly_memory_fact_key(text) to authenticated, service_role;

-- The set this change moves, named by this change.
--
-- It is not admin_audit_logs. That table needs a real administrator - admin_id is uuid not null
-- references profiles(id) - and a migration has none, so the insert failed twice and the archive set
-- was never named at all. This table belongs to this change, records every row whose key or status
-- it changes, and is what the rollback reads.
create table if not exists public.memory_rekey_archive (
  id bigserial primary key,
  memory_id uuid not null,
  user_id uuid not null,
  previous_key text,
  new_key text not null,
  previous_status text not null,
  new_status text not null,
  scope text,
  kind text,
  feature text,
  migration text not null,
  created_at timestamptz not null default now()
);

create index if not exists memory_rekey_archive_memory_id_idx
  on public.memory_rekey_archive (memory_id);

alter table public.memory_rekey_archive enable row level security;
revoke all on table public.memory_rekey_archive from public, anon, authenticated;
grant select on table public.memory_rekey_archive to service_role;

-- Both live unique objects, by their live names. They cover archived rows too, which is the only
-- reason the key had to carry the scope and the kind in front of it; only an active row has to be
-- unique now. Dropping them first is also what lets the re-key below put two rows on one key for as
-- long as it takes to choose between them.
alter table public.agent_memories drop constraint if exists agent_memories_user_key_unique;
drop index if exists public.agent_memories_user_key_uniq;

-- The key is the words of the fact, so the column's own CHECK has to admit them. The old check was
-- '^[a-z0-9][a-z0-9_-]{1,63}$': no colon, no Arabic letter, so it would refuse every key this
-- migration writes. The guard that still means something is kept - bounded, and no whitespace.
alter table public.agent_memories drop constraint if exists agent_memories_key_check;
alter table public.agent_memories
  add constraint agent_memories_key_check
  check (char_length(memory_key) between 2 and 200 and memory_key !~ '\s');

-- The older of any pair that collapses onto one key is archived, never deleted, and the set is named
-- before it moves.
--
-- The tie-break is a person row before a conversation row: when a chat line and a fact about him hold
-- the same words, the fact is what he said and the chat line is a log of the turn. After that, the
-- newer row wins. updated_at is not touched - archiving is not the row being said again, and moving
-- its date would make an old fact look fresh on the next read.
with keyed as (
  select m.id,
         m.user_id,
         m.memory_key,
         m.kind,
         m.scope,
         m.feature,
         public.suly_memory_fact_key(m.content) as new_key,
         row_number() over (
           partition by m.user_id, public.suly_memory_fact_key(m.content)
           order by (coalesce(m.scope, 'person') = 'person') desc,
                    m.updated_at desc nulls last,
                    m.created_at desc,
                    m.id
         ) as rn
  from public.agent_memories m
  where m.status = 'active'
),
losers as (
  select * from keyed where rn > 1
),
named as (
  insert into public.memory_rekey_archive (
    memory_id, user_id, previous_key, new_key, previous_status, new_status,
    scope, kind, feature, migration
  )
  select id, user_id, memory_key, new_key, 'active', 'archived',
         scope, kind, feature, '20261215160000'
  from losers
  returning memory_id, new_key
)
update public.agent_memories m
set status = 'archived',
    memory_key = named.new_key
from named
where named.memory_id = m.id;

-- Every other row gets the signature as its key, and is named before it moves. An archived row is
-- free to hold the key of the row that replaced it now that the index only covers active rows, so
-- the key needs no suffix to keep the archive step's losers apart.
with target as (
  select m.id,
         m.user_id,
         m.memory_key,
         m.status,
         m.scope,
         m.kind,
         m.feature,
         public.suly_memory_fact_key(m.content) as new_key
  from public.agent_memories m
  where m.memory_key is distinct from public.suly_memory_fact_key(m.content)
),
named as (
  insert into public.memory_rekey_archive (
    memory_id, user_id, previous_key, new_key, previous_status, new_status,
    scope, kind, feature, migration
  )
  select id, user_id, memory_key, new_key, status, status,
         scope, kind, feature, '20261215160000'
  from target
  returning memory_id, new_key
)
update public.agent_memories m
set memory_key = named.new_key
from named
where named.memory_id = m.id;

-- The index is the guard now. Two active rows holding one key is exactly what the archive step above
-- exists to prevent; if one is left, this statement fails and the whole migration rolls back instead
-- of leaving a memory with a fact in it twice.
create unique index if not exists agent_memories_active_user_key_uniq
  on public.agent_memories (user_id, memory_key)
  where status = 'active';

-- The write path upserts on (user_id, memory_key), and an upsert can only infer a partial index when
-- it names the same predicate. The body is the live one from 20261215140000 unchanged except for the
-- predicate on the conflict target: without it, every write raises 42P10 and the writer's catch
-- swallows it, which is how memory stopped being written once already.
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
