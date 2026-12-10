-- 20261210050000_provider_key_placement.sql
--
-- NOT APPLIED. Branch only, part of the batch.
--
-- Automatic placement, the part the database has to hold: the mode switch, and a
-- durable record of what was distributed and where. The sentence the person reads
-- comes through his own conversation with Instinct, not from a screen nobody opens,
-- so the record exists to be read later and the sentence is sent by whoever owns that
-- conversation.
--
-- Manual mode stands the automation aside: it measures and proposes, writes no model
-- row, enables nothing, and records the proposal so the person can place the key
-- himself without the automation fighting him.
--
-- Rollback is in the footer.

begin;

-- 1. The switch. One row, so reading it never depends on ordering.
create table if not exists public.suly_provider_key_placement_settings (
  id boolean primary key default true check (id),
  mode text not null default 'auto' check (mode in ('auto', 'manual')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.suly_provider_key_placement_settings (id, mode)
values (true, 'auto')
on conflict (id) do nothing;

-- 2. The record of every placement run, including the ones manual mode only proposed.
create table if not exists public.suly_provider_key_placement_notices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  provider_id integer,
  provider_name text not null,
  key_label text not null,
  mode text not null check (mode in ('auto', 'manual')),
  placed_count integer not null default 0,
  skipped_count integer not null default 0,
  summary text not null,
  detail jsonb not null default '{}'::jsonb,
  delivered_at timestamptz
);

create index if not exists suly_provider_key_placement_notices_recent
  on public.suly_provider_key_placement_notices (created_at desc);

alter table public.suly_provider_key_placement_settings enable row level security;
alter table public.suly_provider_key_placement_notices enable row level security;

-- 3. Reads and writes, service_role only, same guard style as the other suly_service_*
--    functions: an explicit auth.role() check and a pinned search_path.
create or replace function public.suly_service_placement_mode()
returns text
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_mode text;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select mode into v_mode from public.suly_provider_key_placement_settings where id;
  return coalesce(v_mode, 'auto');
end;
$$;

create or replace function public.suly_admin_set_placement_mode(p_mode text)
returns text
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if p_mode not in ('auto', 'manual') then
    raise exception 'mode must be auto or manual' using errcode = '22023';
  end if;
  if not public.suly_is_admin() then
    raise exception 'administrator rights are required' using errcode = '42501';
  end if;
  insert into public.suly_provider_key_placement_settings (id, mode, updated_at, updated_by)
  values (true, p_mode, now(), auth.uid())
  on conflict (id) do update set mode = excluded.mode, updated_at = now(), updated_by = excluded.updated_by;
  return p_mode;
end;
$$;

create or replace function public.suly_service_record_placement_notice(
  p_provider_id integer,
  p_provider_name text,
  p_key_label text,
  p_mode text,
  p_placed integer,
  p_skipped integer,
  p_summary text,
  p_detail jsonb
)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  insert into public.suly_provider_key_placement_notices
    (provider_id, provider_name, key_label, mode, placed_count, skipped_count, summary, detail)
  values
    (p_provider_id, p_provider_name, p_key_label, p_mode,
     coalesce(p_placed, 0), coalesce(p_skipped, 0), p_summary, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.suly_service_placement_mode() from public;
revoke all on function public.suly_admin_set_placement_mode(text) from public;
revoke all on function public.suly_service_record_placement_notice(integer, text, text, text, integer, integer, text, jsonb) from public;
grant execute on function public.suly_service_placement_mode() to service_role;
grant execute on function public.suly_admin_set_placement_mode(text) to authenticated, service_role;
grant execute on function public.suly_service_record_placement_notice(integer, text, text, text, integer, integer, text, jsonb) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_service_record_placement_notice(integer, text, text, text, integer, integer, text, jsonb);
--   drop function if exists public.suly_admin_set_placement_mode(text);
--   drop function if exists public.suly_service_placement_mode();
--   drop table if exists public.suly_provider_key_placement_notices;
--   drop table if exists public.suly_provider_key_placement_settings;
-- commit;
--
-- After the rollback nothing remembers a placement run and nothing switches mode.
