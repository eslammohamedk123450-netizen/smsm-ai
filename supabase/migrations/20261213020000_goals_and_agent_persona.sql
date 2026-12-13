-- أهدافي وشخصية الوكيل: the goals a person sets with the bot, the daily check-in against them,
-- and the name and personality he gives his own agent.
--
-- One record serves both surfaces. The site reads through the `suly_*_self` functions, which are
-- scoped to auth.uid(); the bot reads and writes through the `suly_service_*` functions, which are
-- scoped to the user id the router already resolved. Both go through the same row, so a goal the
-- person set in the chat is the goal the site shows, and a check-in he taps on the site is the
-- check-in the bot remembers the next morning.
--
-- Nothing here is readable by a signed-in client directly: RLS is on with no policies and the
-- client roles are revoked, exactly like invites and the vault. A stolen session cannot read
-- another account's goals, and a person cannot write a goal onto somebody else's account.
--
-- "Today" is Cairo's today. The database runs in UTC and a check-in at 1am in Cairo would
-- otherwise land on the previous day, which would break both the streak and the daily question.

begin;

create table if not exists public.suly_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  detail text check (detail is null or char_length(detail) <= 600),
  unit text check (unit is null or char_length(btrim(unit)) between 1 and 24),
  target_value numeric check (target_value is null or target_value > 0),
  current_value numeric not null default 0 check (current_value >= 0),
  status text not null default 'active' check (status in ('active', 'paused', 'done')),
  started_on date not null default ((now() at time zone 'Africa/Cairo')::date),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.suly_goals is
  'One row per goal a person set with the bot or on the site. current_value is where he is now; target_value is where he wants to be, and is optional for goals that are not a number.';

create index if not exists suly_goals_user_idx
  on public.suly_goals (user_id, status, created_at desc);

create table if not exists public.suly_goal_checkins (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.suly_goals (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'Africa/Cairo')::date),
  note text check (note is null or char_length(note) <= 500),
  value numeric check (value is null or value >= 0),
  created_at timestamptz not null default now(),
  unique (goal_id, day)
);

comment on table public.suly_goal_checkins is
  'One row per goal per day: the daily check-in. Tapping again the same day updates that day rather than adding a second row, so a streak is days, not taps.';

create index if not exists suly_goal_checkins_user_idx
  on public.suly_goal_checkins (user_id, day desc);

create table if not exists public.suly_agent_personas (
  user_id uuid primary key references auth.users (id) on delete cascade,
  agent_name text check (agent_name is null or char_length(btrim(agent_name)) between 1 and 40),
  personality text check (personality is null or char_length(personality) <= 600),
  updated_at timestamptz not null default now()
);

comment on table public.suly_agent_personas is
  'The name and personality a person gave his own agent. Solina stays the product; this is what he calls the one that talks to him.';

alter table public.suly_goals enable row level security;
alter table public.suly_goal_checkins enable row level security;
alter table public.suly_agent_personas enable row level security;

revoke all on table public.suly_goals from public, anon, authenticated;
revoke all on table public.suly_goal_checkins from public, anon, authenticated;
revoke all on table public.suly_agent_personas from public, anon, authenticated;

/**
 * The goals of one account, with what the site and the bot both need to say about each: how far
 * along it is, how many days it was checked in, and whether today is one of them.
 *
 * streak: consecutive days ending today, or ending yesterday when today is still open. A goal
 * checked in on Monday and Wednesday but not Tuesday has a streak of 1 on Wednesday.
 */
create or replace function public.suly_goals_for(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with today as (
    select (now() at time zone 'Africa/Cairo')::date as day
  )
  select coalesce(jsonb_agg(goal order by goal_sort), '[]'::jsonb)
  from (
    select
      jsonb_build_object(
        'id', g.id,
        'title', g.title,
        'detail', g.detail,
        'unit', g.unit,
        'target_value', g.target_value,
        'current_value', g.current_value,
        'status', g.status,
        'started_on', g.started_on,
        'completed_at', g.completed_at,
        'created_at', g.created_at,
        'updated_at', g.updated_at,
        'progress_pct', case
          when g.target_value is not null and g.target_value > 0
            then least(100, round((g.current_value / g.target_value) * 100)::integer)
          else null
        end,
        'checkin_count', (
          select count(*)::integer from public.suly_goal_checkins c where c.goal_id = g.id
        ),
        'last_checkin_day', (
          select max(c.day) from public.suly_goal_checkins c where c.goal_id = g.id
        ),
        'checked_in_today', exists (
          select 1 from public.suly_goal_checkins c, today t where c.goal_id = g.id and c.day = t.day
        ),
        'streak', coalesce((
          select count(*)::integer
          from (
            select c.day,
                   row_number() over (order by c.day desc) as rn
              from public.suly_goal_checkins c
             where c.goal_id = g.id
          ) run
          where run.day = (select day from today) - ((run.rn - 1)::integer)
        ), 0)
      ) as goal,
      case g.status when 'active' then 0 when 'paused' then 1 else 2 end as goal_sort,
      g.created_at
    from public.suly_goals g
    where g.user_id = p_user
  ) rows;
$$;

revoke all on function public.suly_goals_for(uuid) from public, anon, authenticated;

/** The caller's own goals. The site's list and its goal cards read from here. */
create or replace function public.suly_goals_self()
returns jsonb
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
  return public.suly_goals_for(v_user);
end;
$$;

revoke all on function public.suly_goals_self() from public;
grant execute on function public.suly_goals_self() to authenticated, service_role;

/** The bot's door to the same list, scoped to the account the router already resolved. */
create or replace function public.suly_service_goals(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$ select public.suly_goals_for(p_user_id) $$;

revoke all on function public.suly_service_goals(uuid) from public, anon, authenticated;
grant execute on function public.suly_service_goals(uuid) to service_role;

/** One goal and its last thirty check-ins: the goal detail screen. */
create or replace function public.suly_goal_for(p_user uuid, p_goal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_goal jsonb;
  v_checkins jsonb;
begin
  select goal into v_goal
    from jsonb_array_elements(public.suly_goals_for(p_user)) goal
   where goal ->> 'id' = p_goal_id::text
   limit 1;

  if v_goal is null then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'day', c.day,
           'note', c.note,
           'value', c.value,
           'created_at', c.created_at
         ) order by c.day desc), '[]'::jsonb)
    into v_checkins
    from (
      select * from public.suly_goal_checkins
       where goal_id = p_goal_id and user_id = p_user
       order by day desc
       limit 30
    ) c;

  return v_goal || jsonb_build_object('checkins', v_checkins);
end;
$$;

revoke all on function public.suly_goal_for(uuid, uuid) from public, anon, authenticated;

create or replace function public.suly_goal_self(p_goal_id uuid)
returns jsonb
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
  return public.suly_goal_for(v_user, p_goal_id);
end;
$$;

revoke all on function public.suly_goal_self(uuid) from public;
grant execute on function public.suly_goal_self(uuid) to authenticated, service_role;

create or replace function public.suly_service_goal(p_user_id uuid, p_goal_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$ select public.suly_goal_for(p_user_id, p_goal_id) $$;

revoke all on function public.suly_service_goal(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_service_goal(uuid, uuid) to service_role;

/**
 * A new goal. Returns the created goal in the same shape the list uses, so the bot can answer with
 * the real numbers it just wrote instead of repeating the request back.
 */
create or replace function public.suly_goal_create_for(
  p_user uuid,
  p_title text,
  p_detail text default null,
  p_unit text default null,
  p_target numeric default null,
  p_current numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_goal jsonb;
  v_title text := btrim(coalesce(p_title, ''));
  v_detail text := nullif(btrim(coalesce(p_detail, '')), '');
  v_unit text := nullif(btrim(coalesce(p_unit, '')), '');
begin
  if char_length(v_title) = 0 then
    raise exception 'goal_title_required' using errcode = '22023';
  end if;
  if char_length(v_title) > 120 then
    raise exception 'goal_title_too_long' using errcode = '22023';
  end if;
  if v_detail is not null and char_length(v_detail) > 600 then
    raise exception 'goal_detail_too_long' using errcode = '22023';
  end if;
  if v_unit is not null and char_length(v_unit) > 24 then
    raise exception 'goal_unit_too_long' using errcode = '22023';
  end if;
  if p_target is not null and p_target <= 0 then
    raise exception 'goal_target_must_be_positive' using errcode = '22023';
  end if;

  -- A goal with a target and no starting point starts at zero; one with a starting point higher
  -- than its target is already done, and says so instead of sitting at 100% forever.
  insert into public.suly_goals (user_id, title, detail, unit, target_value, current_value, status)
  values (p_user, v_title, v_detail, v_unit, p_target, coalesce(p_current, 0),
          case when p_target is not null and coalesce(p_current, 0) >= p_target then 'done' else 'active' end)
  returning id into v_id;

  if p_target is not null and coalesce(p_current, 0) >= p_target then
    update public.suly_goals set completed_at = now() where id = v_id;
  end if;

  select goal into v_goal
    from jsonb_array_elements(public.suly_goals_for(p_user)) goal
   where goal ->> 'id' = v_id::text;
  return v_goal;
end;
$$;

revoke all on function public.suly_goal_create_for(uuid, text, text, text, numeric, numeric) from public, anon, authenticated;

create or replace function public.suly_goal_create(
  p_title text,
  p_detail text default null,
  p_unit text default null,
  p_target numeric default null,
  p_current numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_goal_create_for(v_user, p_title, p_detail, p_unit, p_target, p_current);
end;
$$;

revoke all on function public.suly_goal_create(text, text, text, numeric, numeric) from public;
grant execute on function public.suly_goal_create(text, text, text, numeric, numeric) to authenticated, service_role;

create or replace function public.suly_service_goal_create(
  p_user_id uuid,
  p_title text,
  p_detail text default null,
  p_unit text default null,
  p_target numeric default null,
  p_current numeric default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$ select public.suly_goal_create_for(p_user_id, p_title, p_detail, p_unit, p_target, p_current) $$;

revoke all on function public.suly_service_goal_create(uuid, text, text, text, numeric, numeric) from public, anon, authenticated;
grant execute on function public.suly_service_goal_create(uuid, text, text, text, numeric, numeric) to service_role;

/**
 * Where he is now, or a new state for the goal. Only the fields given are touched. A goal that
 * reaches its target becomes done, and a goal moved back below its target becomes active again, so
 * the status is never a separate thing somebody has to remember to set.
 */
create or replace function public.suly_goal_update_for(
  p_user uuid,
  p_goal_id uuid,
  p_current numeric default null,
  p_status text default null,
  p_title text default null,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_goal public.suly_goals;
  v_status text;
begin
  select * into v_goal from public.suly_goals where id = p_goal_id and user_id = p_user;
  if not found then
    raise exception 'goal_not_found' using errcode = 'P0002';
  end if;
  if p_status is not null and p_status not in ('active', 'paused', 'done') then
    raise exception 'goal_status_invalid' using errcode = '22023';
  end if;
  if p_title is not null and char_length(btrim(p_title)) = 0 then
    raise exception 'goal_title_required' using errcode = '22023';
  end if;

  v_status := coalesce(p_status, v_goal.status);
  if p_status is null then
    if v_goal.target_value is not null and coalesce(p_current, v_goal.current_value) >= v_goal.target_value then
      v_status := 'done';
    elsif v_goal.status = 'done' and p_current is not null and p_current < v_goal.target_value then
      v_status := 'active';
    end if;
  end if;

  update public.suly_goals set
    current_value = coalesce(p_current, current_value),
    status = v_status,
    title = coalesce(nullif(btrim(coalesce(p_title, '')), ''), title),
    detail = case when p_detail is null then detail else nullif(btrim(p_detail), '') end,
    completed_at = case when v_status = 'done' then coalesce(completed_at, now()) else null end,
    updated_at = now()
  where id = p_goal_id and user_id = p_user;

  return public.suly_goal_for(p_user, p_goal_id);
end;
$$;

revoke all on function public.suly_goal_update_for(uuid, uuid, numeric, text, text, text) from public, anon, authenticated;

create or replace function public.suly_goal_update(
  p_goal_id uuid,
  p_current numeric default null,
  p_status text default null,
  p_title text default null,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_goal_update_for(v_user, p_goal_id, p_current, p_status, p_title, p_detail);
end;
$$;

revoke all on function public.suly_goal_update(uuid, numeric, text, text, text) from public;
grant execute on function public.suly_goal_update(uuid, numeric, text, text, text) to authenticated, service_role;

create or replace function public.suly_service_goal_update(
  p_user_id uuid,
  p_goal_id uuid,
  p_current numeric default null,
  p_status text default null,
  p_title text default null,
  p_detail text default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$ select public.suly_goal_update_for(p_user_id, p_goal_id, p_current, p_status, p_title, p_detail) $$;

revoke all on function public.suly_service_goal_update(uuid, uuid, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.suly_service_goal_update(uuid, uuid, numeric, text, text, text) to service_role;

/**
 * The daily check-in. One row per goal per day: a second tap the same day rewrites that day's note
 * and value instead of adding a day, so the streak counts days he showed up, not taps he made.
 * A check-in that carries a value also moves the goal's current value, because the two are the
 * same act: "أنا عملت النهاردة ٢٠ دقيقة" is both the day and the new total.
 */
create or replace function public.suly_goal_checkin_for(
  p_user uuid,
  p_goal_id uuid,
  p_note text default null,
  p_value numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_goal public.suly_goals;
  v_day date := (now() at time zone 'Africa/Cairo')::date;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_goal from public.suly_goals where id = p_goal_id and user_id = p_user;
  if not found then
    raise exception 'goal_not_found' using errcode = 'P0002';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'goal_note_too_long' using errcode = '22023';
  end if;

  insert into public.suly_goal_checkins (goal_id, user_id, day, note, value)
  values (p_goal_id, p_user, v_day, v_note, p_value)
  on conflict (goal_id, day) do update
    set note = coalesce(excluded.note, public.suly_goal_checkins.note),
        value = coalesce(excluded.value, public.suly_goal_checkins.value);

  if p_value is not null then
    perform public.suly_goal_update_for(p_user, p_goal_id, p_value, null, null, null);
  end if;

  return public.suly_goal_for(p_user, p_goal_id);
end;
$$;

revoke all on function public.suly_goal_checkin_for(uuid, uuid, text, numeric) from public, anon, authenticated;

create or replace function public.suly_goal_checkin(
  p_goal_id uuid,
  p_note text default null,
  p_value numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_goal_checkin_for(v_user, p_goal_id, p_note, p_value);
end;
$$;

revoke all on function public.suly_goal_checkin(uuid, text, numeric) from public;
grant execute on function public.suly_goal_checkin(uuid, text, numeric) to authenticated, service_role;

create or replace function public.suly_service_goal_checkin(
  p_user_id uuid,
  p_goal_id uuid,
  p_note text default null,
  p_value numeric default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$ select public.suly_goal_checkin_for(p_user_id, p_goal_id, p_note, p_value) $$;

revoke all on function public.suly_service_goal_checkin(uuid, uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.suly_service_goal_checkin(uuid, uuid, text, numeric) to service_role;

/** The name and personality this account gave its agent, or empty values when it gave none. */
create or replace function public.suly_agent_persona_for(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce((
    select jsonb_build_object(
             'name', p.agent_name,
             'personality', p.personality,
             'updated_at', p.updated_at
           )
      from public.suly_agent_personas p
     where p.user_id = p_user
  ), jsonb_build_object('name', null, 'personality', null, 'updated_at', null));
$$;

revoke all on function public.suly_agent_persona_for(uuid) from public, anon, authenticated;

create or replace function public.suly_agent_persona_self()
returns jsonb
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
  return public.suly_agent_persona_for(v_user);
end;
$$;

revoke all on function public.suly_agent_persona_self() from public;
grant execute on function public.suly_agent_persona_self() to authenticated, service_role;

create or replace function public.suly_service_agent_persona(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$ select public.suly_agent_persona_for(p_user_id) $$;

revoke all on function public.suly_service_agent_persona(uuid) from public, anon, authenticated;
grant execute on function public.suly_service_agent_persona(uuid) to service_role;

/**
 * Set the name, the personality, or both. An empty string clears that field, so the person can go
 * back to plain Solina without asking anyone. The name is what the bot answers to; the personality
 * is how it talks, and neither changes what the product is or what it will refuse to do.
 */
create or replace function public.suly_agent_persona_set_for(
  p_user uuid,
  p_name text default null,
  p_personality text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_personality text := nullif(btrim(coalesce(p_personality, '')), '');
begin
  if p_name is not null and v_name is not null and char_length(v_name) > 40 then
    raise exception 'persona_name_too_long' using errcode = '22023';
  end if;
  if p_personality is not null and char_length(v_personality) > 600 then
    raise exception 'persona_personality_too_long' using errcode = '22023';
  end if;

  insert into public.suly_agent_personas as persona (user_id, agent_name, personality, updated_at)
  values (p_user, v_name, v_personality, now())
  on conflict (user_id) do update
    set agent_name = case when p_name is null then persona.agent_name else excluded.agent_name end,
        personality = case when p_personality is null then persona.personality else excluded.personality end,
        updated_at = now();

  return public.suly_agent_persona_for(p_user);
end;
$$;

revoke all on function public.suly_agent_persona_set_for(uuid, text, text) from public, anon, authenticated;

create or replace function public.suly_agent_persona_set(
  p_name text default null,
  p_personality text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_agent_persona_set_for(v_user, p_name, p_personality);
end;
$$;

revoke all on function public.suly_agent_persona_set(text, text) from public;
grant execute on function public.suly_agent_persona_set(text, text) to authenticated, service_role;

create or replace function public.suly_service_agent_persona_set(
  p_user_id uuid,
  p_name text default null,
  p_personality text default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$ select public.suly_agent_persona_set_for(p_user_id, p_name, p_personality) $$;

revoke all on function public.suly_service_agent_persona_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.suly_service_agent_persona_set(uuid, text, text) to service_role;

commit;
