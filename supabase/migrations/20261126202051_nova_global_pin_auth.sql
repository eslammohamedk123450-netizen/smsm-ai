-- 20261126202051_nova_global_pin_auth.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_owner_pin_auth (;

id smallint primary key check (id = 1),;

user_id uuid not null unique references auth.users(id) on delete cascade,;

pin_salt text not null check (pin_salt ~ '^[0-9a-f]{32}$'),;

pin_hash text not null check (pin_hash ~ '^[0-9a-f]{64}$'),;

failed_attempts integer not null default 0 check (failed_attempts between 0 and 6),;

locked_until timestamptz,;

created_at timestamptz not null default now(),;

updated_at timestamptz not null default now();

);

create table if not exists public.nova_owner_sessions (;

token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),;

user_id uuid not null references auth.users(id) on delete cascade,;

expires_at timestamptz not null,;

created_at timestamptz not null default now(),;

last_used_at timestamptz not null default now();

);

create index if not exists nova_owner_sessions_expiry_idx;

on public.nova_owner_sessions (expires_at);

alter table public.nova_owner_pin_auth enable row level security;

alter table public.nova_owner_sessions enable row level security;

revoke all on public.nova_owner_pin_auth from anon, authenticated;

revoke all on public.nova_owner_sessions from anon, authenticated;

grant all on public.nova_owner_pin_auth to service_role;

grant all on public.nova_owner_sessions to service_role;

create or replace function public.nova_record_pin_failure();

returns table(failed_attempts integer, locked_until timestamptz);

language sql;

security definer;

set search_path = '';

as $$;

update public.nova_owner_pin_auth;

set failed_attempts = least(public.nova_owner_pin_auth.failed_attempts + 1, 6),;

locked_until = case;

when public.nova_owner_pin_auth.failed_attempts + 1 >= 6;

then now() + interval '10 minutes';

else public.nova_owner_pin_auth.locked_until;

end,;

updated_at = now();

where id = 1;

returning public.nova_owner_pin_auth.failed_attempts,;

public.nova_owner_pin_auth.locked_until;

$$;

revoke all on function public.nova_record_pin_failure() from public, anon, authenticated;

grant execute on function public.nova_record_pin_failure() to service_role;
