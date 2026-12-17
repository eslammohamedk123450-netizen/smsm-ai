-- 20261127122410_nova_persistent_conversation_history.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table if not exists public.nova_conversations (;

id uuid primary key default gen_random_uuid(),;

user_id uuid not null,;

persona text not null check (persona in ('soly','soleen')),;

title text not null default 'محادثة جديدة',;

created_at timestamptz not null default now(),;

updated_at timestamptz not null default now();

);

create index if not exists nova_conversations_owner_updated_idx on public.nova_conversations(user_id, updated_at desc);

create table if not exists public.nova_messages (;

id uuid primary key default gen_random_uuid(),;

conversation_id uuid not null references public.nova_conversations(id) on delete cascade,;

user_id uuid not null,;

role text not null check (role in ('user','assistant')),;

content text not null check (char_length(content) between 1 and 12000),;

created_at timestamptz not null default now();

);

create index if not exists nova_messages_conversation_created_idx on public.nova_messages(conversation_id, created_at asc);

create index if not exists nova_messages_owner_created_idx on public.nova_messages(user_id, created_at desc);

alter table public.nova_conversations enable row level security;

alter table public.nova_messages enable row level security;

revoke all on public.nova_conversations from anon, authenticated;

revoke all on public.nova_messages from anon, authenticated;

grant all on public.nova_conversations to service_role;

grant all on public.nova_messages to service_role;
