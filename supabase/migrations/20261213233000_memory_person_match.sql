-- 20261213233000_memory_person_match.sql
--
-- Does this account already know the answer to this message?
--
-- A live turn asked «إيه أخبار مقابلة الشغل؟». The account had the fact - «معايا مقابلة
-- شغل يوم الأحد الساعة ١١ الصبح» - and the answer was «مفيش أخبار محددة عن مقابلة شغل
-- ليك في المصادر اللي طلعت». The word «أخبار» put the turn on the live-search route, and
-- a turn on that route answers from what it searched, not from what it remembers.
--
-- The router needs this answer before it chooses the route, which is why it is a small
-- function of its own and not the full context read: one boolean, one table, no ranking,
-- so it can be asked on every turn without paying for the whole memory block.
--
-- True when an active person-scope memory matches the message, either whole or by any
-- word of three letters or more - the same lexical rule the memory read uses, so the two
-- cannot disagree about what counts as a match.

begin;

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
    select lower(btrim(coalesce(p_query, ''))) as text
  )
  select exists (
    select 1
    from public.agent_memories m, q
    where m.user_id = p_user_id
      and m.scope = 'person'
      and m.status = 'active'
      and char_length(q.text) >= 3
      and (
        position(q.text in lower(m.content)) > 0
        or exists (
          select 1 from regexp_split_to_table(q.text, '\s+') as word
          where char_length(word) >= 3
            and position(word in lower(m.content)) > 0
        )
      )
  );
$$;

revoke all on function public.suly_memory_person_match(uuid, text) from public, anon, authenticated;
grant execute on function public.suly_memory_person_match(uuid, text) to service_role;

comment on function public.suly_memory_person_match(uuid, text) is
  'بتعرفي الإجابة من اللي هو قاله؟ boolean واحد بيتسأل قبل ما الدور يختار طريق البحث.';

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213233000', 'memory_person_match')
on conflict (version) do nothing;
