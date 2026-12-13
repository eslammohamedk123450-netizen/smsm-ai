-- Linking by code: the site mints a short code, he types it in the bot, the account is linked.
--
-- The URL path needs a browser, a sign-in and a page hop. This one needs one thing he already has
-- open: the chat. The code is generated server-side, shown once, and stored only as a hash - the
-- same rule the link secret follows. Guessing is stopped by the attempt lock, not by length.

begin;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.telegram_link_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists telegram_link_codes_live_idx
  on public.telegram_link_codes (user_id)
  where used_at is null;

alter table public.telegram_link_codes enable row level security;
revoke all on public.telegram_link_codes from anon, authenticated;
grant all on public.telegram_link_codes to service_role;

comment on table public.telegram_link_codes is
  'One-time linking codes, stored hashed. Read and written only by the bot and the two RPCs below.';

create table if not exists public.telegram_code_attempts (
  telegram_user_id bigint primary key,
  failures integer not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz
);

alter table public.telegram_code_attempts enable row level security;
revoke all on public.telegram_code_attempts from anon, authenticated;
grant all on public.telegram_code_attempts to service_role;

-- ---------------------------------------------------------------------------------------------
-- The site: mint a code for the signed-in account
-- ---------------------------------------------------------------------------------------------
create or replace function public.suly_telegram_link_code_create()
returns table (code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea;
  v_code text := '';
  v_expires timestamptz := now() + interval '10 minutes';
  i integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- One live code per account: minting a new one kills the old.
  update public.telegram_link_codes
     set used_at = now()
   where user_id = v_user
     and used_at is null;
  v_bytes := extensions.gen_random_bytes(6);
  for i in 0..5 loop
    -- The alphabet has 30 symbols, not 32: 0/O, 1/I/L and U are out. Indexing by 32 dropped a
    -- character whenever a byte landed on 30 or 31, which is how the first live code came back
    -- five characters long (E39CQ). Index by the length of the string itself.
    v_code := v_code || substr(
      v_alphabet,
      (get_byte(v_bytes, i) % length(v_alphabet)) + 1,
      1
    );
  end loop;
  insert into public.telegram_link_codes (code_hash, user_id, expires_at)
  values (encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), v_user, v_expires);
  return query select v_code, v_expires;
end;
$$;

revoke all on function public.suly_telegram_link_code_create() from public;
grant execute on function public.suly_telegram_link_code_create() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The site: does this account have a live code, and until when
-- ---------------------------------------------------------------------------------------------
create or replace function public.suly_telegram_link_code_state()
returns table (active boolean, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_expires timestamptz;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select c.expires_at
    into v_expires
    from public.telegram_link_codes c
   where c.user_id = v_user
     and c.used_at is null
     and c.expires_at > now()
   order by c.created_at desc
   limit 1;
  if v_expires is null then
    return query select false, null::timestamptz;
    return;
  end if;
  return query select true, v_expires;
end;
$$;

revoke all on function public.suly_telegram_link_code_state() from public;
grant execute on function public.suly_telegram_link_code_state() to authenticated, service_role;

commit;
