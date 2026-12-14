-- Undo 20261214040000_github_app_config_null_role_gate.sql.
--
-- Puts the bare comparison back, which is a worse guard on purpose: a rollback restores the prior
-- behaviour, it does not improve it. The function body is otherwise identical.
create or replace function public.suly_github_app_config()
returns table(configured boolean, app_id text, slug text, client_id text, client_secret text, private_key text, webhook_secret text)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'vault'
as $function$
declare
  v_row public.github_app%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_row from public.github_app where id = true;
  if not found or v_row.client_id is null then
    return query select false, null::text, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  return query
    select true,
           v_row.app_id,
           v_row.slug,
           v_row.client_id,
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.client_secret_vault_id),
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.private_key_vault_id),
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.webhook_secret_vault_id);
end;
$function$;
