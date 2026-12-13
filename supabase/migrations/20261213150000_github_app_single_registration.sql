-- The GitHub App registration happens once, and the store refuses to replace it.
--
-- Before this file, suly_github_app_store was a plain upsert on the single row where id = true: any
-- caller that got through the registration endpoint overwrote the app id, client id, client secret
-- and private key. With the endpoint open, "whoever finishes last owns the product's GitHub app".
-- Closing the endpoint alone would not fix that - one bypass, one replayed token, one future bug in
-- the gate, and the app changes hands silently. So the refusal lives here, in the store, where the
-- write actually happens.
--
-- Two deliberate choices:
--   * the same app id may be stored again. That is a secret rotation for the app we already own, and
--     it is the recovery path if a secret is lost. A different app id is what gets refused.
--   * a row with no registered_by counts as the owner's own: it was written before this gate existed,
--     from his browser, during the first registration. After this file every new row records who
--     registered it, so the exception applies to that one row and never again.
--
-- No `begin;` and no `commit;` here on purpose: the runner owns the transaction.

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

  if found
     and v_row.app_id is not null and btrim(v_row.app_id) <> ''
     and btrim(v_row.app_id) <> btrim(p_app_id)
     and v_row.registered_by is not null
     and (p_registered_by is null or v_row.registered_by <> p_registered_by) then
    raise exception 'github app already registered as % by %', v_row.app_id, v_row.registered_by
      using errcode = '23505';
  end if;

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
    registered_by = coalesce(excluded.registered_by, public.github_app.registered_by),
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.suly_github_app_store(text, text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.suly_github_app_store(text, text, text, text, text, text, uuid) to service_role;

-- The row that exists now was registered from his own browser before this gate: slug
-- solina-assistant, app id 6197399, created under his personal GitHub account, secrets written
-- straight to Vault by the function. Record who registered it, so the exception for an unrecorded
-- row applies to nothing and the refusal covers this row too.
update public.github_app
   set registered_by = 'f980820b-f59d-453c-9df8-2b9afc695c74'::uuid,
       updated_at = now()
 where id = true
   and registered_by is null;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213150000', 'github_app_single_registration')
on conflict (version) do nothing;
