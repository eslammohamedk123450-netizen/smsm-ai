-- Language courses: a curriculum a person chose, the lessons under it, and what they have finished.
--
-- The course is built by the agent (the `course.*` skills in ai-router) and read by the site through
-- the functions at the bottom, so the same account sees the same progress in the bot and on the
-- page. Nothing here is readable by a signed-in client directly: RLS is on with no policies and the
-- client roles are revoked, so a stolen session cannot enumerate somebody else's courses. Every
-- function is scoped to auth.uid().
--
-- A lesson row exists from the moment the course is made, with `content` null: the curriculum is
-- cheap and comes in one model call, the lesson body is written when the person actually opens that
-- lesson. That is what keeps a twelve-lesson course at one call instead of twelve.
--
-- This file is meant to be re-runnable. Every object is created only if it is missing, and every
-- constraint is named, dropped and re-added, so a second run heals an older definition instead of
-- leaving it in place. The two places where a value here has to equal a value in the code are
-- called out where they are written: the level vocabulary and the score range.
begin;

create table if not exists public.language_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  target_language text not null,
  target_language_name text not null,
  -- Must equal CourseLevel in supabase/functions/ai-router/skills/families/courses.ts
  -- ('a1'..'c2'). The three words the form offers (مبتدئ/متوسط/متقدم) are normalised to a1/b1/c1
  -- by the skill before it ever reaches this row, so the column never sees an Arabic level.
  level text not null,
  goal text not null,
  title text not null,
  curriculum jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.language_courses is
  'One row per course a person asked for: the language, the level, the goal and the curriculum titles.';

create table if not exists public.course_lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.language_courses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  position integer not null,
  title text not null,
  focus text,
  grammar_point text,
  -- {"title","goal","vocabulary":[{"word","meaning","pronunciation"}],"grammar":[...],"practice":[...]}
  -- pronunciation is the target word written in Arabic letters, the way a person writes a sound
  -- down; it is never the word again and never the meaning again.
  content jsonb,
  completed_at timestamptz,
  score integer,
  created_at timestamptz not null default now()
);

comment on table public.course_lessons is
  'One row per lesson. `content` is null until that lesson is opened; completed_at is the progress.';

-- Named, dropped and re-added: a re-run replaces the definition rather than failing on the name, and
-- an older table that predates one of these ends up with the current one.
do $$
begin
  alter table public.language_courses drop constraint if exists language_courses_level_check;
  alter table public.language_courses add constraint language_courses_level_check
    check (level in ('a1', 'a2', 'b1', 'b2', 'c1', 'c2'));

  alter table public.course_lessons drop constraint if exists course_lessons_position_check;
  alter table public.course_lessons add constraint course_lessons_position_check
    check (position >= 1);

  -- Must equal the range the skills and the site clamp to (course.finish clamps to 0..100,
  -- suly_course_complete_self refuses anything else). A score written by code that this check
  -- rejects would fail the whole insert on the live project.
  alter table public.course_lessons drop constraint if exists course_lessons_score_check;
  alter table public.course_lessons add constraint course_lessons_score_check
    check (score is null or (score >= 0 and score <= 100));

  alter table public.course_lessons drop constraint if exists course_lessons_course_position_key;
  alter table public.course_lessons add constraint course_lessons_course_position_key
    unique (course_id, position);
end $$;

create index if not exists language_courses_owner_idx
  on public.language_courses (user_id, updated_at desc);

create index if not exists course_lessons_course_idx
  on public.course_lessons (course_id, position);

create index if not exists course_lessons_owner_idx
  on public.course_lessons (user_id, completed_at);

alter table public.language_courses enable row level security;
alter table public.course_lessons enable row level security;

-- There are deliberately no policies on either table, and re-running this must not leave one behind
-- from an earlier version: if a policy is ever added it is dropped by name first, the way the
-- constraints above are.
drop policy if exists language_courses_owner_read on public.language_courses;
drop policy if exists course_lessons_owner_read on public.course_lessons;

revoke all on table public.language_courses from public, anon, authenticated;
revoke all on table public.course_lessons from public, anon, authenticated;

/**
 * Every course the caller owns, newest first, with how far they got. The site's list page reads
 * this and nothing else, so a number on that page is always the number of rows the bot also sees.
 */
create or replace function public.suly_courses_self()
returns table (
  course_id uuid,
  target_language text,
  target_language_name text,
  level text,
  goal text,
  title text,
  lessons_total integer,
  lessons_done integer,
  next_position integer,
  next_title text,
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
    select
      c.id,
      c.target_language,
      c.target_language_name,
      c.level,
      c.goal,
      c.title,
      coalesce(count(l.id), 0)::integer,
      coalesce(count(l.completed_at), 0)::integer,
      (select min(l2.position) from public.course_lessons l2
        where l2.course_id = c.id and l2.completed_at is null),
      (select l3.title from public.course_lessons l3
        where l3.course_id = c.id and l3.completed_at is null
        order by l3.position limit 1),
      c.created_at,
      c.updated_at
    from public.language_courses c
    left join public.course_lessons l on l.course_id = c.id
   where c.user_id = v_user
   group by c.id
   order by c.updated_at desc;
end;
$$;

/**
 * One course with its lessons and whatever content has been written. A course that is not the
 * caller's is "not found", not "forbidden": the page must not confirm that somebody else's course
 * id exists.
 */
create or replace function public.suly_course_self(p_course_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_course public.language_courses;
  v_lessons jsonb;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_course
    from public.language_courses c
   where c.id = p_course_id and c.user_id = v_user;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'lesson_id', l.id,
           'position', l.position,
           'title', l.title,
           'focus', l.focus,
           'grammar_point', l.grammar_point,
           'content', l.content,
           'completed_at', l.completed_at,
           'score', l.score
         ) order by l.position), '[]'::jsonb)
    into v_lessons
    from public.course_lessons l
   where l.course_id = v_course.id and l.user_id = v_user;

  return jsonb_build_object(
    'course_id', v_course.id,
    'title', v_course.title,
    'target_language', v_course.target_language,
    'target_language_name', v_course.target_language_name,
    'level', v_course.level,
    'goal', v_course.goal,
    'curriculum', v_course.curriculum,
    'created_at', v_course.created_at,
    'lessons', v_lessons
  );
end;
$$;

/**
 * Marks one of the caller's lessons finished. Idempotent: finishing the same lesson twice keeps the
 * first timestamp and takes the better score, so a double tap or a retried request cannot move the
 * progress backwards.
 */
create or replace function public.suly_course_complete_self(p_lesson_id uuid, p_score integer default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_lesson public.course_lessons;
  v_done integer;
  v_total integer;
  v_next public.course_lessons;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_score is not null and (p_score < 0 or p_score > 100) then
    raise exception 'score must be between 0 and 100' using errcode = '22023';
  end if;

  select * into v_lesson
    from public.course_lessons l
   where l.id = p_lesson_id and l.user_id = v_user;
  if not found then
    return null;
  end if;

  update public.course_lessons l
     set completed_at = coalesce(l.completed_at, now()),
         score = case
                   when p_score is null then l.score
                   when l.score is null then p_score
                   else greatest(l.score, p_score)
                 end
   where l.id = v_lesson.id;

  update public.language_courses c
     set updated_at = now()
   where c.id = v_lesson.course_id and c.user_id = v_user;

  select count(*)::integer, count(l.completed_at)::integer
    into v_total, v_done
    from public.course_lessons l
   where l.course_id = v_lesson.course_id;

  select * into v_next
    from public.course_lessons l
   where l.course_id = v_lesson.course_id and l.completed_at is null
   order by l.position
   limit 1;

  return jsonb_build_object(
    'lesson_id', v_lesson.id,
    'done', v_done,
    'total', v_total,
    'next_lesson_id', v_next.id,
    'next_position', v_next.position,
    'next_title', v_next.title
  );
end;
$$;

/** Deletes one of the caller's courses and its lessons. Anybody else's id deletes nothing. */
create or replace function public.suly_course_delete_self(p_course_id uuid)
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

  delete from public.language_courses c
   where c.id = p_course_id and c.user_id = v_user;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.suly_courses_self() from public, anon;
revoke all on function public.suly_course_self(uuid) from public, anon;
revoke all on function public.suly_course_complete_self(uuid, integer) from public, anon;
revoke all on function public.suly_course_delete_self(uuid) from public, anon;

grant execute on function public.suly_courses_self() to authenticated;
grant execute on function public.suly_course_self(uuid) to authenticated;
grant execute on function public.suly_course_complete_self(uuid, integer) to authenticated;
grant execute on function public.suly_course_delete_self(uuid) to authenticated;

commit;
