-- The daily usage cap for the free launch.
--
-- There is no paid tier yet. What keeps a free account bounded is a per-user, per-day allowance of
-- messages and generated images, counted in this database. The numbers are data, not code: they
-- live in `app_settings` so the owner can change them without a rebuild.
--
-- The day is the person's day, not UTC: the counter rolls at midnight Africa/Cairo, which is the
-- timezone the product is used in, and the reply a person sees can name that reset.

create table if not exists public.user_daily_usage (
  user_id uuid not null,
  usage_day date not null,
  messages_used integer not null default 0,
  images_used integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_day)
);

alter table public.user_daily_usage enable row level security;

-- Seeded defaults. Both are plain settings rows so the number is changed with one update.
insert into public.app_settings (setting_key, setting_value) values
  ('daily_message_limit', '50'),
  ('daily_image_limit', '6')
on conflict (setting_key) do nothing;

/** The free-launch limits as numbers. A missing or unreadable row falls back to the seeded value. */
create or replace function public.suly_daily_limits()
returns table (message_limit integer, image_limit integer)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    coalesce((select nullif(regexp_replace(s.setting_value, '\D', '', 'g'), '')::integer
                from public.app_settings s where s.setting_key = 'daily_message_limit'), 50),
    coalesce((select nullif(regexp_replace(s.setting_value, '\D', '', 'g'), '')::integer
                from public.app_settings s where s.setting_key = 'daily_image_limit'), 6);
$$;

revoke all on function public.suly_daily_limits() from public;
grant execute on function public.suly_daily_limits() to authenticated, service_role;

/**
 * Counts one use of `p_kind` ('message' or 'image') for the given user today and answers whether it
 * was allowed. The increment only happens when the use is allowed, so a refused attempt costs
 * nothing. `resets_at` is the next Cairo midnight, which is what the refusal message names.
 */
create or replace function public.suly_consume_daily_quota(p_user_id uuid, p_kind text)
returns table (allowed boolean, used integer, daily_limit integer, resets_at timestamptz)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_day date := (now() at time zone 'Africa/Cairo')::date;
  v_resets timestamptz := ((v_day + 1)::timestamp at time zone 'Africa/Cairo');
  v_limits record;
  v_row record;
  v_used integer;
  v_limit integer;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  if p_kind not in ('message', 'image') then
    raise exception 'unknown quota kind %', p_kind using errcode = '22023';
  end if;
  select * into v_limits from public.suly_daily_limits();
  v_limit := case when p_kind = 'message' then v_limits.message_limit else v_limits.image_limit end;

  insert into public.user_daily_usage (user_id, usage_day)
  values (p_user_id, v_day)
  on conflict (user_id, usage_day) do nothing;

  select u.messages_used, u.images_used into v_row
    from public.user_daily_usage u
   where u.user_id = p_user_id and u.usage_day = v_day
   for update;

  v_used := case when p_kind = 'message' then v_row.messages_used else v_row.images_used end;

  if v_used >= v_limit then
    return query select false, v_used, v_limit, v_resets;
    return;
  end if;

  update public.user_daily_usage u
     set messages_used = u.messages_used + case when p_kind = 'message' then 1 else 0 end,
         images_used = u.images_used + case when p_kind = 'image' then 1 else 0 end,
         updated_at = now()
   where u.user_id = p_user_id and u.usage_day = v_day;

  return query select true, v_used + 1, v_limit, v_resets;
end;
$$;

revoke all on function public.suly_consume_daily_quota(uuid, text) from public;
grant execute on function public.suly_consume_daily_quota(uuid, text) to service_role;

/** What the account screen shows: today's allowance for the signed-in person. */
create or replace function public.suly_daily_quota_self()
returns table (
  message_limit integer,
  messages_used integer,
  image_limit integer,
  images_used integer,
  resets_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_day date := (now() at time zone 'Africa/Cairo')::date;
  v_resets timestamptz := ((v_day + 1)::timestamp at time zone 'Africa/Cairo');
  v_limits record;
  v_row record;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into v_limits from public.suly_daily_limits();
  select u.messages_used, u.images_used into v_row
    from public.user_daily_usage u
   where u.user_id = v_user and u.usage_day = v_day;
  return query select
    v_limits.message_limit,
    coalesce(v_row.messages_used, 0),
    v_limits.image_limit,
    coalesce(v_row.images_used, 0),
    v_resets;
end;
$$;

revoke all on function public.suly_daily_quota_self() from public;
grant execute on function public.suly_daily_quota_self() to authenticated, service_role;
