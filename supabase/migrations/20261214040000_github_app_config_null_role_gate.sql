-- The GitHub app's private key must not answer a caller whose role claim is absent.
--
-- suly_github_app_config guards itself with `auth.role() <> 'service_role'`. With no JWT the role
-- claim is null, and null <> 'service_role' is null, which is not true - so the IF does not fire and
-- the caller gets the row, private key included. That is the same hole as the one fixed in
-- suly_supabase_connection_status tonight, on the worst row in the database.
--
-- Severity, stated plainly rather than dramatised: the null-role path is reachable only from a direct
-- database connection such as the management API, which already holds everything in the database and
-- can read vault.decrypted_secrets itself. A request through PostgREST always carries a role claim
-- ('anon', 'authenticated', 'service_role'), so this was never a way in for a client. It is still a
-- guard that does not guard, and it costs one line to make it real.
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
  if coalesce(auth.role(), '') <> 'service_role' then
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
