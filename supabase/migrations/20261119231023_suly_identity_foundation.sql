-- 20261119231023_suly_identity_foundation.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create table public.profiles (;

id uuid primary key references auth.users(id) on delete cascade,;

display_name text,;

avatar_url text,;

locale text not null default 'ar' check (locale in ('ar', 'en')),;

created_at timestamptz not null default now(),;

updated_at timestamptz not null default now();

);

alter table public.profiles enable row level security;

create policy profiles_select_own;

on public.profiles for select;

to authenticated;

using (id = (select auth.uid()));

create policy profiles_update_own;

on public.profiles for update;

to authenticated;

using (id = (select auth.uid()));

with check (id = (select auth.uid()));

grant select, update on public.profiles to authenticated;

create or replace function public.handle_new_user();

returns trigger;

language plpgsql;

security definer;

set search_path = '';

as $$;

begin;

insert into public.profiles (id, display_name);

values (;

new.id,;

nullif(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), '');

);

on conflict (id) do nothing;

return new;

end;

$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

create trigger suly_auth_user_profile_created;

after insert on auth.users;

for each row execute function public.handle_new_user();
