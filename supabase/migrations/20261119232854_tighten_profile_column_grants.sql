-- 20261119232854_tighten_profile_column_grants.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

-- Restrict profile edits to user-controlled fields and maintain server timestamps.;

revoke update on public.profiles from authenticated;

grant update (display_name, avatar_url, locale) on public.profiles to authenticated;

create or replace function public.set_profile_updated_at();

returns trigger;

language plpgsql;

set search_path = '';

as $$;

begin;

new.updated_at = now();

return new;

end;

$$;

revoke all on function public.set_profile_updated_at() from public, anon, authenticated;

create trigger profiles_set_updated_at;

before update on public.profiles;

for each row execute function public.set_profile_updated_at();
