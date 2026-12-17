-- 20261126185859_nova_rate_limit_buckets.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_rate_limit_buckets (;

user_id uuid not null references auth.users(id) on delete cascade,;

action text not null check (char_length(btrim(action)) between 1 and 40),;

window_started_at timestamptz not null default now(),;

request_count integer not null default 0 check (request_count >= 0),;

updated_at timestamptz not null default now(),;

primary key (user_id, action);

);

alter table public.nova_rate_limit_buckets enable row level security;

revoke all on public.nova_rate_limit_buckets from anon, authenticated;

create or replace function public.nova_consume_rate_limit(;

p_user_id uuid, p_action text, p_limit integer, p_window_seconds integer;

);

returns boolean language plpgsql security definer set search_path = '';

as $$;

declare v_count integer;

begin;

if p_user_id is null or p_action is null;

or char_length(btrim(p_action)) not between 1 and 40;

or p_limit is null or p_limit < 1 or p_limit > 1000;

or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 3600 then;

raise exception 'Invalid rate limit arguments';

end if;

insert into public.nova_rate_limit_buckets (user_id, action, window_started_at, request_count);

values (p_user_id, p_action, now(), 1);

on conflict (user_id, action) do update;

set window_started_at = case;

when public.nova_rate_limit_buckets.window_started_at + make_interval(secs => p_window_seconds) <= now();

then now() else public.nova_rate_limit_buckets.window_started_at end,;

request_count = case;

when public.nova_rate_limit_buckets.window_started_at + make_interval(secs => p_window_seconds) <= now();

then 1 else public.nova_rate_limit_buckets.request_count + 1 end,;

updated_at = now();

returning request_count into v_count;

return v_count <= p_limit;

end;

$$;

revoke all on function public.nova_consume_rate_limit(uuid,text,integer,integer) from public, anon, authenticated;

grant execute on function public.nova_consume_rate_limit(uuid,text,integer,integer) to service_role;
