-- 20261119232036_profile_display_name_metadata.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

-- Keep the profile display name in sync with the metadata submitted by the client.;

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

coalesce(;

nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''),;

nullif(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), '');

);

);

on conflict (id) do nothing;

return new;

end;

$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
