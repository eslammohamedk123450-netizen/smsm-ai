-- One fact is one row: the store keyed a memory by a hash of its exact text, so «بحب القهوة السادة»
-- and «أنا بحب القهوة السادة» were two rows that both looked true. The key is the content words now.
--
-- This migration does three things and changes nothing else:
--   1. adds public.suly_memory_fact_key(text), the same rule the write path uses in TypeScript
--      (lowercase, diacritics and punctuation out, words of three letters or more, scaffolding and
--      negation out, unique, sorted, joined with a dash, prefixed «fact:»);
--   2. re-keys the rows already in the store, so tomorrow's sentence lands on today's row instead of
--      beside it. Where two rows collapse onto one key the newer one keeps the key and the older is
--      archived - never deleted - and each archived row is named in admin_audit_logs, because a set
--      that cannot be named afterwards cannot be rolled back;
--   3. leaves every row's updated_at alone, so an old fact does not start looking fresh.
--
-- Two things are deliberate and must stay deliberate:
--   * No character class whose meaning depends on the database. Under a C ctype [[:alnum:]] does not
--     match Arabic letters; a negated class would strip every Arabic word, every row would key to
--     'fact:', and step 2 would collapse an entire Arabic memory to one row per user. The punctuation
--     is an explicit list and the diacritics are an explicit range.
--   * No length cap on either side. The key is the whole signature in TypeScript and here alike; a cap
--     on one side only would make a long fact miss its own row, and a cap on both would collide two
--     facts that differ past the cut.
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

-- The older of any pair that collapses onto one key is archived, never deleted.
--
-- The partition carries scope, kind and feature: a conversation row and a person row can hold the
-- same words, and archiving a fact about him because a chat row is newer would be this migration
-- losing something he said. updated_at is not touched - archiving is not the row being said again,
-- and moving its date would make an old fact look fresh on the next read.
with keyed as (
  select id,
         row_number() over (
           partition by user_id,
                        public.suly_memory_fact_key(content),
                        scope,
                        kind,
                        coalesce(feature, '')
           order by updated_at desc nulls last, created_at desc, id
         ) as rn
  from public.agent_memories
  where status = 'active'
),
archived as (
  update public.agent_memories m
  set status = 'archived'
  from keyed
  where keyed.id = m.id
    and keyed.rn > 1
  returning m.id, m.memory_key, m.scope, m.kind, m.feature
)
insert into public.admin_audit_logs (
  action, target_table, target_id, old_value, new_value, created_at
)
select
  'memory_rekey_archive',
  'agent_memories',
  archived.id::text,
  jsonb_build_object(
    'status', 'active',
    'memory_key', archived.memory_key,
    'scope', archived.scope,
    'kind', archived.kind,
    'feature', archived.feature
  ),
  jsonb_build_object(
    'status', 'archived',
    'reason', 'same fact as a newer row after re-keying',
    'migration', '20261215160000'
  ),
  now()
from archived;

-- The unique index is (user_id, memory_key) and it applies to archived rows too, so the rows that
-- just lost the race cannot keep the key they collapsed onto. They get the same key with their own id
-- on the end: still traceable to the fact they hold, and never colliding with the row that won.
update public.agent_memories
set memory_key = scope || ':' || kind || ':' || public.suly_memory_fact_key(content) || ':dup:' || id::text
where id in (
  select a.target_id::uuid
  from public.admin_audit_logs a
  where a.action = 'memory_rekey_archive'
    and a.new_value->>'migration' = '20261215160000'
);

-- The key carries the scope and the kind in front of the signature, because the unique index is
-- (user_id, memory_key) and two rows in different scopes can hold the same words: a chat line and a
-- fact about him are not the same memory, and they must not be forced to share a key or to collapse.
update public.agent_memories
set memory_key = scope || ':' || kind || ':' || public.suly_memory_fact_key(content)
where memory_key is distinct from (scope || ':' || kind || ':' || public.suly_memory_fact_key(content))
  and memory_key not like '%:dup:%';
