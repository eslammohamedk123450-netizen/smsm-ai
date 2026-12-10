-- 20261210070000_user_request_budget.sql
--
-- NOT APPLIED. Branch only, part of the batch.
--
-- The owner's order at 02:23: he wants to control how many requests a single user may
-- make, and a refusal has to be polite rather than a failure. So the limit is a setting
-- with a per-user override, and the count comes from suly_ai_requests, which already
-- records one row per request with a user_id and a created_at.
--
-- The default is deliberately generous: 60 requests an hour. The point tonight is that
-- the control exists and can be set, not that it throttles anyone by surprise.
--
-- Rollback in the footer.

begin;

create table if not exists public.suly_user_request_limit_settings (
  id boolean primary key default true check (id),
  default_limit integer not null default 60 check (default_limit >= 0),
  window_minutes integer not null default 60 check (window_minutes between 1 and 10080),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.suly_user_request_limit_settings (id, default_limit, window_minutes)
values (true, 60, 60)
on conflict (id) do nothing;

create table if not exists public.suly_user_request_limits (
  user_id uuid primary key,
  request_limit integer not null check (request_limit >= 0),
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.suly_user_request_limit_settings enable row level security;
alter table public.suly_user_request_limits enable row level security;

-- One call answers the three things the router needs: how many were used in the window,
-- what the limit is for this person, and how long the window is.
create or replace function public.suly_service_user_request_budget(
  p_user_id uuid,
  p_window_minutes integer default null
)
returns table(used integer, request_limit integer, window_minutes integer, minutes_until_oldest_expires integer)
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_window integer;
  v_limit integer;
  v_used integer;
  v_oldest timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select s.window_minutes into v_window from public.suly_user_request_limit_settings s where s.id;
  v_window := coalesce(p_window_minutes, v_window, 60);

  select l.request_limit into v_limit from public.suly_user_request_limits l where l.user_id = p_user_id;
  if v_limit is null then
    select s.default_limit into v_limit from public.suly_user_request_limit_settings s where s.id;
  end if;
  v_limit := coalesce(v_limit, 60);

  select count(*), min(r.created_at) into v_used, v_oldest
  from public.suly_ai_requests r
  where r.user_id = p_user_id
    and r.created_at >= now() - make_interval(mins => v_window);

  return query select
    coalesce(v_used, 0),
    v_limit,
    v_window,
    case
      when v_oldest is null then v_window
      else greatest(1, ceil(extract(epoch from (v_oldest + make_interval(mins => v_window) - now())) / 60)::integer)
    end;
end;
$$;

create or replace function public.suly_admin_set_user_request_limit(
  p_user_id uuid,
  p_limit integer,
  p_window_minutes integer default null,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if not public.suly_is_admin() then
    raise exception 'administrator rights are required' using errcode = '42501';
  end if;
  if p_limit < 0 then
    raise exception 'limit cannot be negative' using errcode = '22023';
  end if;

  insert into public.suly_user_request_limits (user_id, request_limit, note, updated_at, updated_by)
  values (p_user_id, p_limit, p_note, now(), auth.uid())
  on conflict (user_id) do update
    set request_limit = excluded.request_limit,
        note = coalesce(excluded.note, public.suly_user_request_limits.note),
        updated_at = now(),
        updated_by = excluded.updated_by;

  if p_window_minutes is not null then
    insert into public.suly_user_request_limit_settings (id, default_limit, window_minutes, updated_at, updated_by)
    values (true, coalesce((select s.default_limit from public.suly_user_request_limit_settings s where s.id), 60), greatest(1, p_window_minutes), now(), auth.uid())
    on conflict (id) do update set window_minutes = greatest(1, excluded.window_minutes), updated_at = now(), updated_by = excluded.updated_by;
  end if;
end;
$$;

create or replace function public.suly_admin_set_default_request_limit(
  p_limit integer,
  p_window_minutes integer default null
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if not public.suly_is_admin() then
    raise exception 'administrator rights are required' using errcode = '42501';
  end if;
  if p_limit < 0 then
    raise exception 'limit cannot be negative' using errcode = '22023';
  end if;
  insert into public.suly_user_request_limit_settings (id, default_limit, window_minutes, updated_at, updated_by)
  values (true, p_limit, coalesce(p_window_minutes, 60), now(), auth.uid())
  on conflict (id) do update
    set default_limit = excluded.default_limit,
        window_minutes = coalesce(excluded.window_minutes, public.suly_user_request_limit_settings.window_minutes),
        updated_at = now(),
        updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.suly_service_user_request_budget(uuid, integer) from public;
revoke all on function public.suly_admin_set_user_request_limit(uuid, integer, integer, text) from public;
revoke all on function public.suly_admin_set_default_request_limit(integer, integer) from public;
grant execute on function public.suly_service_user_request_budget(uuid, integer) to service_role;
grant execute on function public.suly_admin_set_user_request_limit(uuid, integer, integer, text) to authenticated, service_role;
grant execute on function public.suly_admin_set_default_request_limit(integer, integer) to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_admin_set_default_request_limit(integer, integer);
--   drop function if exists public.suly_admin_set_user_request_limit(uuid, integer, integer, text);
--   drop function if exists public.suly_service_user_request_budget(uuid, integer);
--   drop table if exists public.suly_user_request_limits;
--   drop table if exists public.suly_user_request_limit_settings;
-- commit;
--
-- After the rollback there is no per-user request control and nothing is refused.
