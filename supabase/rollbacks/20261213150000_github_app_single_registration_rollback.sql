-- Rollback for 20261213150000_github_app_single_registration.sql.
--
-- Restores the store as it was: a plain upsert on the single row, with no refusal. Rolling this back
-- reopens the hole it closed - anyone who reaches the registration endpoint can replace the app -
-- so it belongs only with the endpoint gate rolled back too.
--
-- No `begin;` and no `commit;`: the runner owns the transaction.

create or replace function public.suly_github_app_store(
  p_app_id text,
  p_slug text,
  p_client_id text,
  p_client_secret text,
  p_private_key text,
  p_webhook_secret text,
  p_registered_by uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.github_app%rowtype;
  v_secret uuid;
  v_key uuid;
  v_hook uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_app_id is null or btrim(p_app_id) = '' or p_client_id is null or btrim(p_client_id) = ''
     or p_client_secret is null or btrim(p_client_secret) = '' or p_private_key is null or btrim(p_private_key) = '' then
    raise exception 'incomplete app registration' using errcode = '22023';
  end if;

  select * into v_row from public.github_app where id = true for update;

  if v_row.client_secret_vault_id is null then
    v_secret := vault.create_secret(btrim(p_client_secret), 'suly-github-app-client-secret', 'GitHub App client secret; never expose to browser clients');
  else
    perform vault.update_secret(v_row.client_secret_vault_id, btrim(p_client_secret), null, null, null);
    v_secret := v_row.client_secret_vault_id;
  end if;

  if v_row.private_key_vault_id is null then
    v_key := vault.create_secret(btrim(p_private_key), 'suly-github-app-private-key', 'GitHub App private key (PEM); never expose to browser clients');
  else
    perform vault.update_secret(v_row.private_key_vault_id, btrim(p_private_key), null, null, null);
    v_key := v_row.private_key_vault_id;
  end if;

  if p_webhook_secret is not null and btrim(p_webhook_secret) <> '' then
    if v_row.webhook_secret_vault_id is null then
      v_hook := vault.create_secret(btrim(p_webhook_secret), 'suly-github-app-webhook-secret', 'GitHub App webhook secret; never expose to browser clients');
    else
      perform vault.update_secret(v_row.webhook_secret_vault_id, btrim(p_webhook_secret), null, null, null);
      v_hook := v_row.webhook_secret_vault_id;
    end if;
  else
    v_hook := v_row.webhook_secret_vault_id;
  end if;

  insert into public.github_app (id, app_id, slug, client_id, client_secret_vault_id, private_key_vault_id, webhook_secret_vault_id, registered_by, updated_at)
  values (true, btrim(p_app_id), nullif(btrim(coalesce(p_slug, '')), ''), btrim(p_client_id), v_secret, v_key, v_hook, p_registered_by, now())
  on conflict (id) do update set
    app_id = excluded.app_id,
    slug = excluded.slug,
    client_id = excluded.client_id,
    client_secret_vault_id = excluded.client_secret_vault_id,
    private_key_vault_id = excluded.private_key_vault_id,
    webhook_secret_vault_id = excluded.webhook_secret_vault_id,
    registered_by = excluded.registered_by,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.suly_github_app_store(text, text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.suly_github_app_store(text, text, text, text, text, text, uuid) to service_role;
