-- 20261126182808_nova_vault_rpc_service_role.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create or replace function public.nova_store_api_secret(p_name text, p_secret text);

returns uuid;

language plpgsql;

security definer;

set search_path = '';

as $$;

declare v_secret_id uuid;

begin;

if p_secret is null or length(p_secret) < 8 or length(p_secret) > 4096 then;

raise exception 'Invalid API key';

end if;

select (vault.create_secret(p_secret, left(coalesce(p_name, 'NOVA provider key'), 100), 'NOVA provider API credential')).id;

into v_secret_id;

return v_secret_id;

end;

$$;

create or replace function public.nova_read_api_secret(p_secret_id uuid);

returns text;

language sql;

security definer;

set search_path = '';

as $$;

select decrypted_secret from vault.decrypted_secrets where id = p_secret_id limit 1;

$$;

revoke all on function public.nova_store_api_secret(text,text) from public, anon, authenticated;

revoke all on function public.nova_read_api_secret(uuid) from public, anon, authenticated;

grant execute on function public.nova_store_api_secret(text,text) to service_role;

grant execute on function public.nova_read_api_secret(uuid) to service_role;
