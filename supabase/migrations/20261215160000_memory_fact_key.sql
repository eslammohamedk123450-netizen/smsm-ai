-- One fact is one row: the store keyed a memory by a hash of its exact text, so «بحب القهوة السادة»
-- and «أنا بحب القهوة السادة» were two rows that both looked true. The key is the content words now.
--
-- This migration does two things and changes nothing else:
--   1. adds public.suly_memory_fact_key(text), the same rule the write path uses in TypeScript
--      (lowercase, diacritics and punctuation out, words of three letters or more, scaffolding and
--      negation out, unique, sorted, joined with a dash, prefixed «fact:»);
--   2. re-keys the rows already in the store, so tomorrow's sentence lands on today's row instead of
--      beside it. Where two rows collapse onto one key the newer one keeps the key and the older is
--      archived - not deleted, and its updated_at is left alone so its age stays honest.
--
-- The TypeScript and the SQL must produce the same string. They are checked against each other on the
-- live function, because a unit test here cannot call Postgres.

create or replace function public.suly_memory_fact_key(p_content text)
returns text
language sql
immutable
as $$
  with cleaned as (
    select regexp_replace(
             regexp_replace(lower(coalesce(p_content, '')), '[ً-ٰ]', '', 'g'),
             '[^[:alnum:][:space:]]', ' ', 'g'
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
$$;

revoke all on function public.suly_memory_fact_key(text) from public, anon;
grant execute on function public.suly_memory_fact_key(text) to authenticated, service_role;

-- The older of any pair that collapses onto one key is archived, never deleted. updated_at is left
-- alone: archiving is not the row being said again, and moving its date would make an old fact look
-- fresh on the next read.
with keyed as (
  select id,
         row_number() over (
           partition by user_id, public.suly_memory_fact_key(content)
           order by updated_at desc nulls last, created_at desc, id
         ) as rn
  from public.agent_memories
  where status = 'active'
)
update public.agent_memories m
set status = 'archived'
from keyed
where keyed.id = m.id
  and keyed.rn > 1;

update public.agent_memories
set memory_key = public.suly_memory_fact_key(content)
where memory_key is distinct from public.suly_memory_fact_key(content);
