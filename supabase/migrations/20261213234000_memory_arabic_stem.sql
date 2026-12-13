-- 20261213234000_memory_arabic_stem.sql
--
-- «سفري» is not «سفر».
--
-- The matcher compared the message against the memory as raw text: the whole query as a
-- substring, or any word of three letters or more. Arabic carries its grammar on the end
-- of the word, so «معايا سفر يوم الخميس» did not match «إيه أخبار سفري؟» - the possessive
-- ي broke the substring - and the turn went to search again. Special-casing one phrasing
-- would only move the hole.
--
-- public.suly_arabic_stem(text) normalises a phrase to the words it is made of, the same
-- way on both sides of the comparison:
--   * alef forms (أ إ آ) to ا, ى to ي, ة to ه, ؤ to و, ئ to ي;
--   * diacritics and tatweel removed;
--   * the definite article ال removed;
--   * a trailing possessive or plural ending removed (كما هما ها هم هن نا ات ين ون ي ه ك)
--     when at least three letters remain.
-- It is not a grammar: it is one rule applied to both sides, which is what makes the two
-- able to agree. The gate and the read path both call it.

begin;

create or replace function public.suly_arabic_stem(p_text text)
returns text
language sql
immutable
as $$
  with cleaned as (
    select lower(
      translate(
        -- punctuation first («سفري؟» is not «سفري»), then diacritics and tatweel, then the
        -- letter forms Arabic writes two ways.
        regexp_replace(
          regexp_replace(coalesce(p_text, ''), '[[:punct:]]', ' ', 'g'),
          '[\u064B-\u0652\u0640]', '', 'g'
        ),
        'أإآىةؤئ',
        'ااايهوي'
      )
    ) as t
  ),
  words as (
    select unnest(regexp_split_to_array(t, '\s+')) as w
    from cleaned
  ),
  trimmed as (
    select
      case
        when char_length(w) <= 3 then w
        when w like 'ال%' and char_length(w) > 5 then substr(w, 3)
        else w
      end as w
    from words
    where btrim(w) <> ''
  ),
  stripped as (
    select
      case
        when char_length(w) <= 3 then w
        else coalesce(
          nullif(regexp_replace(w, '(كما|هما|ها|هم|هن|نا|ات|ين|ون|ي|ه|ك)$', ''), ''),
          w
        )
      end as w
    from trimmed
  )
  select array_to_string(array(select w from stripped), ' ');
$$;

-- The gate: does an active person memory match this message, after the same stemming.
create or replace function public.suly_memory_person_match(
  p_user_id uuid,
  p_query text
)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (
    select public.suly_arabic_stem(p_query) as text
  )
  select exists (
    select 1
    from public.agent_memories m, q
    where m.user_id = p_user_id
      and m.scope = 'person'
      and m.status = 'active'
      and char_length(q.text) >= 3
      and (
        position(q.text in public.suly_arabic_stem(m.content)) > 0
        or exists (
          select 1
          from unnest(regexp_split_to_array(q.text, '\s+')) as word
          join unnest(regexp_split_to_array(public.suly_arabic_stem(m.content), '\s+')) as body on true
          where char_length(word) >= 3
            and (body = word or body like word || '%')
        )
      )
  );
$$;

-- The read path ranks with the same rule, so the gate and the prompt cannot disagree
-- about whether a memory matched.
create or replace function public.suly_memory_context(
  p_user_id uuid,
  p_query text default null,
  p_limit integer default 12
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (
    select public.suly_arabic_stem(p_query) as text
  ),
  person_scored as (
    select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at,
      case
        when length(q.text) >= 3
          and position(q.text in public.suly_arabic_stem(m.content)) > 0 then 2
        when exists (
          select 1
          from unnest(regexp_split_to_array(q.text, '\s+')) as word
          join unnest(regexp_split_to_array(public.suly_arabic_stem(m.content), '\s+')) as body on true
          where char_length(word) >= 3 and (body = word or body like word || '%')
        ) then 1
        else 0
      end as lexical
    from public.agent_memories m, q
    where m.user_id = p_user_id
      and m.scope = 'person'
      and m.status = 'active'
      and char_length(btrim(m.content)) > 0
  ),
  person as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'content', content, 'kind', kind, 'title', title,
      'surface', surface, 'importance', importance, 'updated_at', updated_at
    ) order by lexical desc, importance desc, updated_at desc) as rows
    from (
      select * from person_scored
      where lexical > 0 or importance >= 4 or updated_at > now() - interval '45 days'
      order by lexical desc, importance desc, updated_at desc
      limit least(greatest(coalesce(p_limit, 12), 1), 40)
    ) picked
  ),
  conversation as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'content', content, 'kind', kind, 'title', title,
      'surface', surface, 'importance', importance, 'updated_at', updated_at
    ) order by updated_at desc) as rows
    from (
      select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at
      from public.agent_memories m
      where m.user_id = p_user_id
        and m.scope = 'conversation'
        and m.status = 'active'
        and char_length(btrim(m.content)) > 0
      order by m.updated_at desc
      limit 8
    ) recent
  ),
  company as (
    select jsonb_agg(jsonb_build_object(
      'subject', subject, 'fact', fact, 'source', source, 'importance', importance
    ) order by importance desc, updated_at desc) as rows
    from public.suly_company_memory
    where status = 'active'
  ),
  self as (
    select jsonb_agg(jsonb_build_object('aspect', aspect, 'statement', statement) order by aspect, updated_at desc) as rows
    from public.suly_self_memory
    where status = 'active'
  )
  select jsonb_build_object(
    'person', coalesce((select rows from person), '[]'::jsonb),
    'conversation', coalesce((select rows from conversation), '[]'::jsonb),
    'work', coalesce(public.suly_work_slice(p_user_id, p_query, 6),
                     jsonb_build_object('state', '[]'::jsonb, 'entries', '[]'::jsonb)),
    'company', coalesce((select rows from company), '[]'::jsonb),
    'self', coalesce((select rows from self), '[]'::jsonb)
  );
$$;

revoke all on function public.suly_memory_context(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.suly_memory_context(uuid, text, integer) to service_role;

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213234000', 'memory_arabic_stem')
on conflict (version) do nothing;
