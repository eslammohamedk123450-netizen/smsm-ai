-- A connect link that carries our own domain.
-- The person taps solina.suly.cloud, not a vendor's domain. The page at that address exchanges a
-- single-use token for the vendor's hosted sign-in URL and redirects.
create table if not exists public.connect_tokens (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  app text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  used_at timestamptz
);
alter table public.connect_tokens enable row level security;
drop policy if exists connect_tokens_service_only on public.connect_tokens;
create policy connect_tokens_service_only on public.connect_tokens for all using (coalesce(auth.role(), '') = 'service_role') with check (coalesce(auth.role(), '') = 'service_role');

create or replace function public.suly_mint_connect_token(p_user_id uuid, p_app text)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
declare
  minted uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or coalesce(trim(p_app), '') = '' then
    raise exception 'invalid connect token request' using errcode = '22023';
  end if;
  insert into public.connect_tokens (user_id, app) values (p_user_id, lower(trim(p_app)))
    returning token into minted;
  return minted;
end;
$$;

create or replace function public.suly_redeem_connect_token(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
declare
  claimed public.connect_tokens;
  existing public.connect_tokens;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  update public.connect_tokens
    set used_at = now()
    where token = p_token
      and used_at is null
      and expires_at > now()
    returning * into claimed;

  if claimed.token is not null then
    return jsonb_build_object('ok', true, 'user_id', claimed.user_id, 'app', claimed.app);
  end if;

  select * into existing from public.connect_tokens where token = p_token;
  if existing.token is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if existing.used_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'used');
  end if;
  return jsonb_build_object('ok', false, 'reason', 'expired');
end;
$$;

revoke all on function public.suly_mint_connect_token(uuid, text) from public, anon, authenticated;
revoke all on function public.suly_redeem_connect_token(uuid) from public, anon, authenticated;
grant execute on function public.suly_mint_connect_token(uuid, text) to service_role;
grant execute on function public.suly_redeem_connect_token(uuid) to service_role;
