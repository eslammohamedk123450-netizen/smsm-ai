-- 20261127200717_add_owner_scoped_client_error_logs.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_client_errors (;

id bigint generated always as identity primary key,;

user_id uuid not null,;

error_name text not null default 'Error',;

error_message text not null,;

error_stack text,;

stage text,;

app_version text,;

page_url text,;

user_agent text,;

created_at timestamptz not null default now();

);

alter table public.nova_client_errors enable row level security;

revoke all on public.nova_client_errors from anon, authenticated;

create index if not exists nova_client_errors_created_at_idx;

on public.nova_client_errors (created_at desc);
