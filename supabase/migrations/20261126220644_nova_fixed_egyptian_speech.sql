-- 20261126220644_nova_fixed_egyptian_speech.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_speech_settings (;

user_id uuid primary key,;

secret_id uuid not null,;

region text not null check (region ~ '^[a-z0-9-]{2,40}$'),;

created_at timestamptz not null default now(),;

updated_at timestamptz not null default now();

);

alter table public.nova_speech_settings enable row level security;

revoke all on table public.nova_speech_settings from public, anon, authenticated;

grant all on table public.nova_speech_settings to service_role;
