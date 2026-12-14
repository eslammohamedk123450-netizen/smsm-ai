-- الركن الهادي: the games he plays with her, the results she is supposed to remember, the game that
-- is still open, and the film they started.
--
-- The point of the table is the memory, not the log: the site shows one line in her voice ("امبارح
-- كسبتني ٢–١ في الطاولة") and the bot has to say the same thing in a conversation, so both read the
-- same rows. That is why the results live here and not in the browser: a game played on the site is
-- a game the bot knows about the next morning, and the other way round.
--
-- Same shape as goals and invites: nothing is readable by a signed-in client directly. RLS is on
-- with no policies and the client roles are revoked; the site reads and writes through the
-- `suly_corner_*_self` functions, which are scoped to auth.uid(), and the router reads and writes
-- through `suly_corner_*_for`, which takes the user id it already resolved and is granted to
-- service_role only. A stolen session cannot read another account's games.
--
-- "Today" is Cairo's today, because a game at 1am in Cairo is tonight's game, not yesterday's.

begin;

create table if not exists public.suly_corner_games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  game text not null check (game in ('tawla', 'four', 'xo')),
  result text not null check (result in ('you', 'her', 'draw')),
  points_you integer not null default 0 check (points_you >= 0 and points_you <= 3),
  points_her integer not null default 0 check (points_her >= 0 and points_her <= 3),
  seconds integer not null default 0 check (seconds >= 0),
  played_at timestamptz not null default now(),
  detail jsonb not null default '{}'::jsonb
);

comment on table public.suly_corner_games is
  'One finished game of the quiet corner. points_* carry the طاولة multiplier (1 single, 2 gammon, 3 backgammon) so the session score is a sum and not a recount.';

create index if not exists suly_corner_games_user_idx
  on public.suly_corner_games (user_id, played_at desc);

create table if not exists public.suly_corner_sessions (
  user_id uuid not null references auth.users (id) on delete cascade,
  game text not null check (game in ('tawla', 'four', 'xo')),
  state jsonb not null,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);

comment on table public.suly_corner_sessions is
  'The game that is still open, one per account per game. It exists so a board survives a closed tab and so the bot can take a turn in a game he started on the site.';

create table if not exists public.suly_corner_films (
  user_id uuid primary key references auth.users (id) on delete cascade,
  film_id text not null check (char_length(btrim(film_id)) between 1 and 64),
  minutes integer not null check (minutes > 0 and minutes <= 400),
  position_seconds integer not null default 0 check (position_seconds >= 0),
  state text not null default 'paused' check (state in ('paused', 'watching', 'done')),
  started_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.suly_corner_films is
  'The film they are watching together: which one, how long it is, and the minute they stopped at. There is no player here and this table does not pretend otherwise; it is the bookmark the two of them share.';

alter table public.suly_corner_games enable row level security;
alter table public.suly_corner_sessions enable row level security;
alter table public.suly_corner_films enable row level security;

revoke all on table public.suly_corner_games from public, anon, authenticated;
revoke all on table public.suly_corner_sessions from public, anon, authenticated;
revoke all on table public.suly_corner_films from public, anon, authenticated;

-- ---------------------------------------------------------------- the site, as the signed-in person

create or replace function public.suly_corner_games_self(p_limit integer default 30)
returns table (
  id uuid,
  game text,
  result text,
  points_you integer,
  points_her integer,
  seconds integer,
  played_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select g.id, g.game, g.result, g.points_you, g.points_her, g.seconds, g.played_at
  from public.suly_corner_games g
  where g.user_id = auth.uid()
  order by g.played_at desc
  limit greatest(1, least(coalesce(p_limit, 30), 200));
$$;

comment on function public.suly_corner_games_self(integer) is
  'The last games of the signed-in account, newest first. The page needs a handful; the cap stops a client asking for everything.';

create or replace function public.suly_corner_record_self(
  p_game text,
  p_result text,
  p_points_you integer,
  p_points_her integer,
  p_seconds integer default 0,
  p_detail jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  new_id uuid;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_game not in ('tawla', 'four', 'xo') then
    raise exception 'unknown game %', p_game using errcode = '22023';
  end if;
  if p_result not in ('you', 'her', 'draw') then
    raise exception 'unknown result %', p_result using errcode = '22023';
  end if;
  insert into public.suly_corner_games (user_id, game, result, points_you, points_her, seconds, detail)
  values (me, p_game, p_result, coalesce(p_points_you, 0), coalesce(p_points_her, 0), greatest(coalesce(p_seconds, 0), 0), coalesce(p_detail, '{}'::jsonb))
  returning id into new_id;
  delete from public.suly_corner_sessions where user_id = me and game = p_game;
  return new_id;
end;
$$;

comment on function public.suly_corner_record_self(text, text, integer, integer, integer, jsonb) is
  'Records a finished game for the signed-in account and closes the open board for that game in the same call, so a finished game cannot be resumed by accident.';

create or replace function public.suly_corner_session_get_self(p_game text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select coalesce(
    (select s.state from public.suly_corner_sessions s
      where s.user_id = auth.uid() and s.game = p_game),
    'null'::jsonb
  );
$$;

create or replace function public.suly_corner_session_save_self(p_game text, p_state jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_game not in ('tawla', 'four', 'xo') then
    raise exception 'unknown game %', p_game using errcode = '22023';
  end if;
  insert into public.suly_corner_sessions (user_id, game, state, updated_at)
  values (me, p_game, p_state, now())
  on conflict (user_id, game) do update
    set state = excluded.state, updated_at = now();
end;
$$;

create or replace function public.suly_corner_session_clear_self(p_game text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.suly_corner_sessions where user_id = auth.uid() and game = p_game;
$$;

create or replace function public.suly_corner_film_self()
returns table (film_id text, minutes integer, position_seconds integer, state text, started_at timestamptz)
language sql
security definer
set search_path = public
as $$
  select f.film_id, f.minutes, f.position_seconds, f.state, f.started_at
  from public.suly_corner_films f
  where f.user_id = auth.uid();
$$;

create or replace function public.suly_corner_film_set_self(
  p_film_id text,
  p_minutes integer,
  p_position_seconds integer default 0,
  p_state text default 'paused'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if p_state not in ('paused', 'watching', 'done') then
    raise exception 'unknown film state %', p_state using errcode = '22023';
  end if;
  insert into public.suly_corner_films (user_id, film_id, minutes, position_seconds, state, started_at, updated_at)
  values (me, p_film_id, p_minutes, greatest(coalesce(p_position_seconds, 0), 0), p_state,
          case when p_state = 'watching' then now() else null end, now())
  on conflict (user_id) do update
    set film_id = excluded.film_id,
        minutes = excluded.minutes,
        position_seconds = excluded.position_seconds,
        state = excluded.state,
        started_at = case when excluded.state = 'watching' then coalesce(public.suly_corner_films.started_at, now()) else public.suly_corner_films.started_at end,
        updated_at = now();
end;
$$;

revoke all on function public.suly_corner_games_self(integer) from public, anon;
revoke all on function public.suly_corner_record_self(text, text, integer, integer, integer, jsonb) from public, anon;
revoke all on function public.suly_corner_session_get_self(text) from public, anon;
revoke all on function public.suly_corner_session_save_self(text, jsonb) from public, anon;
revoke all on function public.suly_corner_session_clear_self(text) from public, anon;
revoke all on function public.suly_corner_film_self() from public, anon;
revoke all on function public.suly_corner_film_set_self(text, integer, integer, text) from public, anon;

grant execute on function public.suly_corner_games_self(integer) to authenticated;
grant execute on function public.suly_corner_record_self(text, text, integer, integer, integer, jsonb) to authenticated;
grant execute on function public.suly_corner_session_get_self(text) to authenticated;
grant execute on function public.suly_corner_session_save_self(text, jsonb) to authenticated;
grant execute on function public.suly_corner_session_clear_self(text) to authenticated;
grant execute on function public.suly_corner_film_self() to authenticated;
grant execute on function public.suly_corner_film_set_self(text, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------- the router, on behalf of one account

create or replace function public.suly_corner_games_for(p_user uuid, p_limit integer default 10)
returns table (
  game text,
  result text,
  points_you integer,
  points_her integer,
  seconds integer,
  played_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select g.game, g.result, g.points_you, g.points_her, g.seconds, g.played_at
  from public.suly_corner_games g
  where g.user_id = p_user
  order by g.played_at desc
  limit greatest(1, least(coalesce(p_limit, 10), 100));
$$;

comment on function public.suly_corner_games_for(uuid, integer) is
  'The last games of one account, for the router to put in front of the model. Service role only: it takes a user id from the caller, so a signed-in client must never reach it.';

revoke all on function public.suly_corner_games_for(uuid, integer) from public, anon, authenticated;
grant execute on function public.suly_corner_games_for(uuid, integer) to service_role;

insert into supabase_migrations.schema_migrations (version, name, created_by)
values ('20261214070000', 'quiet_corner', 'quiet-corner-lane')
on conflict (version) do nothing;

commit;
