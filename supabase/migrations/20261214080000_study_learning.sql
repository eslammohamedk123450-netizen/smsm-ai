-- Learning section («قسم التعلم»): the material a person gave her, the questions she asked from it,
-- the answers he gave, and the one question he is standing on.
--
-- The agent writes these rows through the `learning.*` skills in ai-router; the site reads them
-- through the functions at the bottom, so the question she asks in the bot and the question the page
-- shows are the same row, and «where he got to» is one record wherever he opens it.
--
-- Nothing here is readable by a signed-in client directly: RLS is on with no policies and the client
-- roles are revoked, so a stolen session cannot enumerate somebody else's material. Every function
-- is scoped to auth.uid(), and an id that is not the caller's is "not found", never "forbidden".
--
-- This file is meant to be re-runnable: every object is created only if it is missing, every
-- constraint is named, dropped and re-added, and the two places where a value here has to equal a
-- value in the code are called out where they are written (the verdict vocabulary and the position
-- floor).
begin;

create table if not exists public.study_materials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  -- What he called it: «كتاب الفيزياء»، «محاضرة ٣». Null when he did not say.
  source_name text,
  lesson_count integer not null default 0,
  -- [{"position":1,"title":"...","text":"..."}] - the lesson bodies as they were split, kept so a
  -- question can be written later without asking him for the material again.
  lessons jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.study_materials is
  'One row per book, lecture set or notes a person added: the lessons split out of it, kept whole.';

create table if not exists public.study_questions (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.study_materials (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  lesson_position integer not null,
  lesson_title text,
  -- Order across the whole material, so "the next question" is one number and not a sort of two.
  position integer not null,
  prompt text not null,
  expected text not null,
  -- Other wordings of the right answer that a person would accept as correct.
  accepted jsonb not null default '[]'::jsonb,
  -- The sentence from the lesson the question was written from. Empty only for a question written
  -- before this column existed; every question the skill stores today carries it.
  passage text not null default '',
  created_at timestamptz not null default now()
);

comment on table public.study_questions is
  'One row per question she asked from the material. `passage` is the lesson sentence it came from.';

create table if not exists public.study_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.study_questions (id) on delete cascade,
  material_id uuid not null references public.study_materials (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  answer text not null,
  -- Must equal Verdict in supabase/functions/ai-router/skills/families/learning.ts
  -- ('right' | 'close' | 'wrong'). The skill normalises before it writes, so the column never sees
  -- an Arabic word for the verdict.
  verdict text not null,
  -- What she actually said back, so the page can show the same sentence the bot sent.
  feedback text,
  answered_at timestamptz not null default now()
);

comment on table public.study_answers is
  'Every answer he gave, with the verdict and the sentence she replied. The log behind the counts.';

create table if not exists public.study_sessions (
  user_id uuid not null references auth.users (id) on delete cascade,
  material_id uuid not null references public.study_materials (id) on delete cascade,
  -- The question he is standing on: what she last asked and he has not answered yet.
  current_question_id uuid references public.study_questions (id) on delete set null,
  asked_at timestamptz,
  -- Right answers in a row. Reset by a wrong one; the page shows it as the streak.
  streak integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, material_id)
);

comment on table public.study_sessions is
  'Where he got to: the open question per material, and the streak. One row per person per material.';

do $$
begin
  alter table public.study_materials drop constraint if exists study_materials_lesson_count_check;
  alter table public.study_materials add constraint study_materials_lesson_count_check
    check (lesson_count >= 0);

  alter table public.study_questions drop constraint if exists study_questions_position_check;
  alter table public.study_questions add constraint study_questions_position_check
    check (position >= 1);

  alter table public.study_questions drop constraint if exists study_questions_lesson_position_check;
  alter table public.study_questions add constraint study_questions_lesson_position_check
    check (lesson_position >= 1);

  alter table public.study_questions drop constraint if exists study_questions_material_position_key;
  alter table public.study_questions add constraint study_questions_material_position_key
    unique (material_id, position);

  alter table public.study_answers drop constraint if exists study_answers_verdict_check;
  alter table public.study_answers add constraint study_answers_verdict_check
    check (verdict in ('right', 'close', 'wrong'));

  alter table public.study_sessions drop constraint if exists study_sessions_streak_check;
  alter table public.study_sessions add constraint study_sessions_streak_check
    check (streak >= 0);
end $$;

create index if not exists study_materials_owner_idx
  on public.study_materials (user_id, updated_at desc);

create index if not exists study_questions_material_idx
  on public.study_questions (material_id, position);

create index if not exists study_questions_owner_idx
  on public.study_questions (user_id, material_id);

create index if not exists study_answers_material_idx
  on public.study_answers (material_id, question_id);

create index if not exists study_answers_owner_idx
  on public.study_answers (user_id, material_id);

alter table public.study_materials enable row level security;
alter table public.study_questions enable row level security;
alter table public.study_answers enable row level security;
alter table public.study_sessions enable row level security;

-- No policies on purpose. Re-running this must not leave one behind from an earlier version, so any
-- policy is dropped by name first, the way the constraints above are.
drop policy if exists study_materials_owner_read on public.study_materials;
drop policy if exists study_questions_owner_read on public.study_questions;
drop policy if exists study_answers_owner_read on public.study_answers;
drop policy if exists study_sessions_owner_read on public.study_sessions;

revoke all on table public.study_materials from public, anon, authenticated;
revoke all on table public.study_questions from public, anon, authenticated;
revoke all on table public.study_answers from public, anon, authenticated;
revoke all on table public.study_sessions from public, anon, authenticated;

/**
 * Every material the caller added, newest first, with how far they got in it. The site's list reads
 * this and nothing else, so a number on that page is the number of rows the bot also sees.
 */
create or replace function public.suly_study_materials_self()
returns table (
  material_id uuid,
  title text,
  source_name text,
  lesson_count integer,
  questions_total integer,
  answered_any integer,
  answered_right integer,
  next_lesson_position integer,
  next_lesson_title text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    with q as (
      select qq.material_id,
             count(*)::integer as total,
             count(distinct a.question_id)::integer as any_answer,
             count(distinct a.question_id) filter (where a.verdict = 'right')::integer as right_answer
        from public.study_questions qq
        left join public.study_answers a
          on a.question_id = qq.id and a.user_id = v_user
       where qq.user_id = v_user
       group by qq.material_id
    ),
    pending as (
      select distinct on (qq.material_id)
             qq.material_id, qq.lesson_position, qq.lesson_title
        from public.study_questions qq
        left join public.study_answers a
          on a.question_id = qq.id and a.user_id = v_user and a.verdict = 'right'
       where qq.user_id = v_user and a.id is null
       order by qq.material_id, qq.position
    )
    select m.id,
           m.title,
           m.source_name,
           m.lesson_count,
           coalesce(q.total, 0),
           coalesce(q.any_answer, 0),
           coalesce(q.right_answer, 0),
           p.lesson_position,
           p.lesson_title,
           m.created_at,
           m.updated_at
      from public.study_materials m
      left join q on q.material_id = m.id
      left join pending p on p.material_id = m.id
     where m.user_id = v_user
     order by m.updated_at desc;
end;
$$;

/**
 * One material with its lessons (titles and bodies), every question, the answer he gave and the
 * verdict, and the question he is standing on. A material that is not the caller's is "not found",
 * not "forbidden": the page must not confirm that somebody else's id exists.
 */
create or replace function public.suly_study_material_self(p_material_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_material public.study_materials;
  v_questions jsonb;
  v_session public.study_sessions;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_material
    from public.study_materials m
   where m.id = p_material_id and m.user_id = v_user;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'question_id', q.id,
           'position', q.position,
           'lesson_position', q.lesson_position,
           'lesson_title', q.lesson_title,
           'prompt', q.prompt,
           'expected', q.expected,
           'accepted', q.accepted,
           'passage', q.passage,
           'answer', a.answer,
           'verdict', a.verdict,
           'feedback', a.feedback,
           'answered_at', a.answered_at
         ) order by q.position), '[]'::jsonb)
    into v_questions
    from public.study_questions q
    left join lateral (
      select aa.answer, aa.verdict, aa.feedback, aa.answered_at
        from public.study_answers aa
       where aa.question_id = q.id and aa.user_id = v_user
       order by aa.answered_at desc
       limit 1
    ) a on true
   where q.material_id = v_material.id and q.user_id = v_user;

  select * into v_session
    from public.study_sessions s
   where s.material_id = v_material.id and s.user_id = v_user;

  return jsonb_build_object(
    'material_id', v_material.id,
    'title', v_material.title,
    'source_name', v_material.source_name,
    'lesson_count', v_material.lesson_count,
    'lessons', v_material.lessons,
    'created_at', v_material.created_at,
    'updated_at', v_material.updated_at,
    'current_question_id', v_session.current_question_id,
    'streak', coalesce(v_session.streak, 0),
    'questions', v_questions
  );
end;
$$;

/**
 * Deletes one of the caller's materials and everything under it. Anybody else's id deletes nothing
 * and says so with a false, so the page never reports a deletion that did not happen.
 */
create or replace function public.suly_study_delete_self(p_material_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_deleted integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  delete from public.study_materials m
   where m.id = p_material_id and m.user_id = v_user;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.suly_study_materials_self() from public, anon;
revoke all on function public.suly_study_material_self(uuid) from public, anon;
revoke all on function public.suly_study_delete_self(uuid) from public, anon;

grant execute on function public.suly_study_materials_self() to authenticated;
grant execute on function public.suly_study_material_self(uuid) to authenticated;
grant execute on function public.suly_study_delete_self(uuid) to authenticated;

commit;
