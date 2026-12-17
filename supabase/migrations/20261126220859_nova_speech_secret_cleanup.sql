-- 20261126220859_nova_speech_secret_cleanup.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create or replace function public.nova_delete_api_secret(p_secret_id uuid);

returns boolean;

language plpgsql;

security definer;

set search_path = '';

as $function$;

begin;

if p_secret_id is null then;

return false;

end if;

perform vault.delete_secret(p_secret_id);

return true;

end;

$function$;

revoke all on function public.nova_delete_api_secret(uuid) from public, anon, authenticated;

grant execute on function public.nova_delete_api_secret(uuid) to service_role;
