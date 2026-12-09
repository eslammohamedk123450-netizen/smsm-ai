-- One speech key for one linked user.
--
-- Voice in and voice out use the key the account holder deposited in the app
-- (Deepgram to transcribe, ElevenLabs to speak). The webhook cannot read the
-- vault directly and must never hold every key, so it asks for exactly one key
-- at a time, for a user who is actually linked to this channel.
--
-- Service role only: a signed-in client cannot call this, and a link that has
-- been revoked stops resolving keys.

begin;

create or replace function public.telegram_speech_secret(
  p_user_id uuid,
  p_slot text
)
returns text
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'vault'
as $function$
declare
  v_slot text := lower(btrim(coalesce(p_slot, '')));
  v_value text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or v_slot = '' then
    raise exception 'invalid request' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.telegram_links l
    where l.user_id = p_user_id
      and l.revoked_at is null
  ) then
    raise exception 'speech_secret_missing' using errcode = 'P0002';
  end if;

  select d.decrypted_secret
    into v_value
  from public.user_vault_entries e
  join vault.decrypted_secrets d on d.id = e.vault_secret_id
  where e.user_id = p_user_id
    and e.slot_key = v_slot
    and 'read' = any (e.allowed_actions)
  order by e.updated_at desc nulls last, e.created_at desc
  limit 1;

  if v_value is null then
    raise exception 'speech_secret_missing' using errcode = 'P0002';
  end if;

  return v_value;
end;
$function$;

comment on function public.telegram_speech_secret(uuid, text) is
  'Returns one deposited speech-provider key for a user linked to the Telegram channel. Service role only.';

revoke all on function public.telegram_speech_secret(uuid, text)
  from public, anon, authenticated;
grant execute on function public.telegram_speech_secret(uuid, text)
  to service_role;

commit;
