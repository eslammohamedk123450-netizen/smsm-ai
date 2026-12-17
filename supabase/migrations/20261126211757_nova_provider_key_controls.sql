-- 20261126211757_nova_provider_key_controls.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create or replace function public.nova_delete_api_provider(p_user_id uuid, p_provider_id uuid);

returns boolean;

language plpgsql;

security definer;

set search_path = '';

as $$;

declare;

v_secret_id uuid;

begin;

select secret_id into v_secret_id;

from public.nova_api_keys;

where id = p_provider_id and user_id = p_user_id;

for update;

if v_secret_id is null then return false; end if;

delete from public.nova_api_keys where id = p_provider_id and user_id = p_user_id;

perform vault.delete_secret(v_secret_id);

return true;

end;

$$;

revoke all on function public.nova_delete_api_provider(uuid, uuid) from public, anon, authenticated;

grant execute on function public.nova_delete_api_provider(uuid, uuid) to service_role;
