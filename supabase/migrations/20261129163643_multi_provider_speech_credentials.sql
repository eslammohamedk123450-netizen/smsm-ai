-- 20261129163643_multi_provider_speech_credentials.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_speech_provider_keys (;

user_id uuid not null references auth.users(id) on delete cascade,;

provider text not null check (provider in ('elevenlabs','sonexlabs','ttsforfree')),;

secret_id uuid not null,;

created_at timestamptz not null default now(),;

updated_at timestamptz not null default now(),;

primary key (user_id, provider);

);

alter table public.nova_speech_provider_keys enable row level security;

revoke all on table public.nova_speech_provider_keys from public, anon, authenticated;

grant all on table public.nova_speech_provider_keys to service_role;

insert into public.nova_speech_provider_keys (user_id, provider, secret_id, created_at, updated_at);

select user_id, region, secret_id, created_at, updated_at;

from public.nova_speech_settings;

where region in ('elevenlabs','sonexlabs','ttsforfree');

on conflict (user_id, provider) do nothing;
