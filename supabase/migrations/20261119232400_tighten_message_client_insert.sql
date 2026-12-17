-- 20261119232400_tighten_message_client_insert.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

-- Force authenticated clients to use the default user role and keep timestamps server-managed.;

alter table public.messages alter column role set default 'user';

revoke insert (role) on public.messages from authenticated;

revoke update (updated_at) on public.conversations from authenticated;

create or replace function public.bump_conversation_updated_at_from_message();

returns trigger;

language plpgsql;

set search_path = '';

as $$;

begin;

-- Updating the title to itself invokes the timestamp trigger without;

-- granting clients direct write access to updated_at.;

update public.conversations;

set title = title;

where id = new.conversation_id;

and user_id = new.user_id;

return new;

end;

$$;

revoke all on function public.bump_conversation_updated_at_from_message() from public, anon, authenticated;
