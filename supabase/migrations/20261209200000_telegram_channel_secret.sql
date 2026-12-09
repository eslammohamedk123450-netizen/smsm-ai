-- The Telegram channel's two secrets live in Supabase Vault, like every other
-- server credential in this project (see the model health token, Tavily,
-- Cloudinary and Composio). Nothing about them sits in an environment file and
-- nothing can print them: the edge function asks this function for a value by
-- name, and only the service role may ask.
--
-- Why not user_vault_entries: that store is the user's own, and reading from it
-- requires an active grant the user approves. A channel's bot token belongs to
-- the service, not to one person's account, and the bot has to answer every
-- linked user, so it must not depend on a single grant staying active.

create or replace function public.telegram_channel_secret(p_name text)
returns text
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'vault'
as $function$
declare
  v_name text := lower(btrim(coalesce(p_name, '')));
  v_value text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'invalid secret name' using errcode = '22023';
  end if;

  select d.decrypted_secret into v_value
  from vault.decrypted_secrets d
  where d.name = v_name;

  if v_value is null then
    raise exception 'telegram_secret_missing' using errcode = 'P0002';
  end if;

  return v_value;
end;
$function$;

comment on function public.telegram_channel_secret(text) is
  'Reads one Telegram channel secret from Supabase Vault by name. Service role only; the value never leaves the server.';

revoke all on function public.telegram_channel_secret(text) from public;
revoke all on function public.telegram_channel_secret(text) from anon;
revoke all on function public.telegram_channel_secret(text) from authenticated;
