-- A person who was sent a link that no longer works should learn that before spending a Google
-- sign-in. This adds the public, rate-limited pre-check the invite page calls before it shows the
-- button.
--
-- What it must never do: tell a prober whether a code existed. A code that never existed, one that
-- was already used, one that was revoked and one that expired all answer the same word.
--
-- Entropy is what makes this safe to expose. Codes are 10 characters from a 32-character alphabet
-- (no I, no O, no 0, no 1), drawn with gen_random_bytes and reduced modulo 32, which is exact
-- because 256 is a multiple of 32. That is 32^10 = 1,125,899,906,842,624 possibilities, about
-- 2^50. One guess in 1.1 quadrillion; a million guesses against one known-open link is a 1 in
-- 1.1 billion chance, and the rate limit below stops a million guesses long before it happens.

create table if not exists public.invite_probes (
  id bigserial primary key,
  ip text not null,
  code text not null,
  created_at timestamptz not null default now()
);

create index if not exists invite_probes_ip_time on public.invite_probes (ip, created_at desc);
create index if not exists invite_probes_code_time on public.invite_probes (code, created_at desc);

alter table public.invite_probes enable row level security;
revoke all on public.invite_probes from anon, authenticated;

create or replace function public.suly_invite_state_public(p_code text)
returns table (state text)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_headers jsonb;
  v_ip text;
  v_ip_hits integer;
  v_code_hits integer;
  v_open boolean;
begin
  v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_ip := coalesce(
    nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'unknown'
  );

  -- Nothing here is worth keeping for long.
  delete from public.invite_probes p where p.created_at < now() - interval '1 day';

  select count(*) into v_ip_hits
    from public.invite_probes p
   where p.ip = v_ip and p.created_at > now() - interval '1 minute';
  if v_ip_hits >= 20 then
    return query select 'throttled'::text;
    return;
  end if;

  select count(*) into v_code_hits
    from public.invite_probes p
   where p.code = v_code and p.created_at > now() - interval '1 minute';
  if v_code_hits >= 10 then
    return query select 'throttled'::text;
    return;
  end if;

  insert into public.invite_probes (ip, code) values (v_ip, v_code);

  if length(v_code) <> 10 then
    return query select 'unavailable'::text;
    return;
  end if;

  select true into v_open
    from public.invites i
   where i.code = v_code
     and i.accepted_at is null
     and i.revoked_at is null
     and (i.expires_at is null or i.expires_at > now())
   limit 1;

  return query select case when coalesce(v_open, false) then 'open' else 'unavailable' end;
  return;
end;
$$;

revoke all on function public.suly_invite_state_public(text) from public;
grant execute on function public.suly_invite_state_public(text) to anon, authenticated;
