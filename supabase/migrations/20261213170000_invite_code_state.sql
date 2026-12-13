-- What a page may know about an invite code before anyone signs in.
--
-- The sign-in screen told a visitor their invite was saved and would be accepted after sign-in,
-- before anything had checked the code. A wrong, used or expired link therefore made a promise the
-- next screen broke. This function is the answer that page needs, and it is deliberately the smallest
-- one: a status and nothing else. It names no inviter, no note, no count and no account, so someone
-- holding a link learns whether it will open the door and nothing about who sent it.
--
-- It answers a stranger for free, and a bot does not get tired, so it is rate limited. The function
-- has no caller identity to key a limit to, so PostgREST's request headers supply the client address
-- and the table holds a digest of it, never the address itself. Over the limit the answer is exactly
-- the answer for a code nobody issued, so the limiter cannot become the oracle this function was
-- written to avoid.

create table if not exists public.invite_code_state_attempts (
  bucket text primary key,
  window_start timestamptz not null default now(),
  attempts integer not null default 0
);

comment on table public.invite_code_state_attempts is
  'Rate-limit buckets for suly_invite_code_state. The key is a digest of the client address, never the address. One row per address, so the table is bounded by the number of distinct clients.';

create index if not exists invite_code_state_attempts_window_idx
  on public.invite_code_state_attempts (window_start);

revoke all on table public.invite_code_state_attempts from public, anon, authenticated;

create or replace function public.suly_invite_code_state(p_code text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_invite public.invites;
  v_address text := '';
  v_bucket text;
  v_attempts integer;
begin
  begin
    v_address := split_part(
      coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''),
      ',', 1);
  exception when others then
    v_address := '';
  end;
  v_bucket := md5(coalesce(nullif(btrim(v_address), ''), 'no-address'));

  insert into public.invite_code_state_attempts as a (bucket, window_start, attempts)
  values (v_bucket, now(), 1)
  on conflict (bucket) do update
     set attempts = case when a.window_start < now() - interval '10 minutes' then 1 else a.attempts + 1 end,
         window_start = case when a.window_start < now() - interval '10 minutes' then now() else a.window_start end
  returning a.attempts into v_attempts;

  -- Twenty questions in ten minutes is more than any person opening a link needs, and the refusal is
  -- the same word an unknown code gets.
  if v_attempts > 20 then
    return 'unknown';
  end if;

  if length(v_code) <> 10 then
    return 'unknown';
  end if;
  select * into v_invite from public.invites i where i.code = v_code;
  if not found then
    return 'unknown';
  end if;
  if v_invite.revoked_at is not null
     or (v_invite.expires_at is not null and v_invite.expires_at <= now()) then
    return 'expired';
  end if;
  -- A live code whose inviter has no allowance left cannot be accepted either, and the page should
  -- say so before the person signs in rather than after.
  if not exists (
    select 1 from public.invite_allowances a
     where a.user_id = v_invite.inviter_id and a.remaining > 0
  ) then
    return 'no_invites';
  end if;
  return 'valid';
end;
$$;

comment on function public.suly_invite_code_state(text) is
  'Whether a code will be accepted, for a page that has not signed anyone in yet. A status only: no inviter, no note, no count.';

revoke all on function public.suly_invite_code_state(text) from public;
grant execute on function public.suly_invite_code_state(text) to anon, authenticated, service_role;
