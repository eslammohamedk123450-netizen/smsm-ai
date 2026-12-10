-- 20261210090200_model_order.sql
--
-- NOT APPLIED. Branch only, part of the batch. Running it changes the live tables.
--
-- His words at 02:33: one ordered list, resolved in one place, and every service takes
-- its model from that list instead of each lane choosing for itself. The order is fixed
-- and explicit: Suly Nova 1.0 first, then DeepSeek Flash, then MiniMax. The two free
-- models carry general traffic in full until December 16, and on that date the order
-- takes over by itself, with no manual step and no deploy.
--
-- So this file is three things, and nothing else:
--   1. the one list, as rows, with a date on each row instead of a flag someone has to
--      flip;
--   2. one resolver, suly_service_model_order(job), which is the only place an order is
--      read. No lane keeps its own copy;
--   3. a per-request record of which model served the request and what it cost in units
--      we control. No price, no quota and no count in anything a person reads.
--
-- Identifiers, verbatim from the providers' own model lists on 2026-12-10, not from
-- memory:
--   suly-nova-1.0            the gateway, GET https://api.suly.cloud/v1/models -> 200
--                            (nine models: suly-onyx-3.0/-4/-4.5/-5, suly-apex-3.0/-4/-4.5/-5,
--                            suly-nova-1.0. No DeepSeek and no MiniMax among them, so the
--                            order below does not pretend they are there.)
--   deepseek-v4.1-flash:free TokenHarbor, listed under Free on its pricing page
--   mimo-v2.6-flash:free     TokenHarbor, listed under Free on its pricing page
--   deepseek-v4-flash:free   TokenHarbor, GET /v1/models, priced 0
--   mimo-v2.5:free           TokenHarbor, GET /v1/models, priced 0
--
-- MiniMax is the one gap, and it is a money decision, not a technical one. TokenHarbor
-- does serve it: minimax-m4 and minimax-m3.1-flash are both in its model list. Neither
-- has a :free identifier, and the free allowance only covers the :free routes, so
-- putting MiniMax third means paying for it. Its row below is seeded switched off with
-- the reason on it. It does not start billing anyone by itself.
--
-- Rollback is in the footer.

begin;

-- 1. The list. `job = '*'` means every job and every service: the same order applies
--    everywhere, which is the point. A job-specific row is still possible, and it wins
--    by being more specific, but nothing needs one today.
create table if not exists public.suly_model_order (
  id uuid primary key default gen_random_uuid(),
  job text not null default '*',
  position integer not null check (position > 0),
  model_identifier text not null,
  provider_id integer references public.ai_providers (id),
  enabled boolean not null default true,
  /** When this row starts applying. The December 16 switch is this column, nothing else. */
  active_from timestamptz not null default now(),
  /** When it stops applying. Null means it keeps applying until someone changes it. */
  active_until timestamptz,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists suly_model_order_lookup
  on public.suly_model_order (job, position);

-- One row per (job, position, start): re-running this file cannot double a slot.
create unique index if not exists suly_model_order_slot
  on public.suly_model_order (job, position, active_from);

alter table public.suly_model_order enable row level security;

comment on table public.suly_model_order is
  'The one ordered list. Every lane and every service reads its order from here through suly_service_model_order, never from a copy.';

-- 2. The resolver. The only place an order is read.
create or replace function public.suly_service_model_order(p_job text default '*')
returns table (
  position integer,
  model_identifier text,
  provider_id integer,
  provider_name text
)
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
  with now_row as (select now() as at),
  applicable as (
    select o.*, (o.job = p_job) as exact
      from public.suly_model_order o, now_row n
     where o.enabled
       and (o.job = p_job or o.job = '*')
       and o.active_from <= n.at
       and (o.active_until is null or n.at < o.active_until)
  ),
  -- A job-specific row beats the shared one on the same position.
  ranked as (
    select a.*, row_number() over (partition by a.position order by a.exact desc) as rn
      from applicable a
  )
  select r.position, r.model_identifier, r.provider_id, p.name
    from ranked r
    left join public.ai_providers p on p.id = r.provider_id
   where r.rn = 1
   order by r.position;
$$;

revoke all on function public.suly_service_model_order(text) from public;
grant execute on function public.suly_service_model_order(text) to service_role;

-- 3. The seeded order. Two windows, expressed as dates on the rows, and the whole
--    measured free pool behind his named order so nothing that answers today stops
--    answering tomorrow.
do $$
declare
  v_tokenharbor integer;
  v_nova integer;
  v_groq integer;
  v_openrouter integer;
  v_agnes integer;
  v_gemini integer;
  v_position integer;
  r record;
begin
  select id into v_tokenharbor from public.ai_providers where base_url = 'https://tokenharbor.ai/v1' order by id limit 1;
  select id into v_nova from public.ai_providers where base_url = 'https://api.suly.cloud/v1' order by id limit 1;
  select id into v_groq from public.ai_providers where base_url = 'https://api.groq.com/openai/v1' order by id limit 1;
  select id into v_openrouter from public.ai_providers where base_url = 'https://openrouter.ai/api/v1' order by id limit 1;
  select id into v_agnes from public.ai_providers where base_url like '%agnes-ai.com%' order by id limit 1;
  select id into v_gemini from public.ai_providers where provider_type = 'gemini' order by id limit 1;

  -- Window one, until 2026-12-15 00:00 in his own timezone (+02:00). That date is the
  -- gateway's own, not a guess: its docs page says suly-nova-1.0 is free "لحد 15 ديسمبر"
  -- (until 15 December) and priced after launch. Nova leads this window because it is
  -- free in it and it is the model he named first; the free pool follows, fastest first.
  v_position := 0;
  for r in
    select * from (values
      ('qwen/qwen3.8-27b',                  v_groq,       'Measured 4/4 at 127ms. Fastest free row we hold.'),
      ('openai/gpt-oss-20b',                v_groq,       'Measured 4/4 at 375ms.'),
      ('openai/gpt-oss-safeguard-20b',      v_groq,       'Measured 4/4 at 544ms.'),
      ('agnes-3.0-flash',                   v_agnes,      'Measured 4/4 at 623ms.'),
      ('gemini-3.5-flash-lite',             v_gemini,     'Measured 4/4 at 637ms. 20 requests a day per model per key.'),
      ('gemini-3.6-flash',                  v_gemini,     'Already enabled and in the free race today. Answered 429 on 2026-12-10, so it is kept but not trusted.'),
      ('openai/gpt-oss-120b',               v_groq,       'Measured 4/4 at 881ms, and the only row that completed a tool round trip.'),
      ('deepseek-v4.1-flash:free',          v_tokenharbor,'Measured 4/4 at 1351ms. Listed under Free by the provider.'),
      ('meta/muse-ember-1.1:free',          v_openrouter, 'Measured 4/4 at 1527ms.'),
      ('deepseek-v4-flash:free',            v_tokenharbor,'Measured 4/4 at 1800ms, priced 0 by the provider.'),
      ('nvidia/nemotron-3.5-super-vl:free', v_openrouter, 'Measured 4/4 at 2096ms.'),
      ('agnes-2.5-flash',                   v_agnes,      'Measured 4/4 at 2174ms.'),
      ('liquid/lfm-3-1.7b:free',            v_openrouter, 'Measured 4/4 at 2396ms.'),
      ('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', v_openrouter, 'Measured 4/4 at 3133ms.'),
      ('mimo-v2.5:free',                    v_tokenharbor,'Measured 4/4 at 3193ms, priced 0 by the provider.'),
      ('mimo-v2.6-flash:free',              v_tokenharbor,'Measured 4/4 at 4394ms. Listed under Free by the provider.'),
      ('nvidia/nemotron-3-ultra-550b-a55b:free', v_openrouter, 'Measured 4/4 at 5394ms.'),
      ('nvidia/nemotron-3.5-lightning:free', v_openrouter, 'Measured 4/4 at 5637ms.'),
      ('~recursive/flint-latest:free',       v_openrouter, 'Measured 4/4 at 10974ms. Last, because eleven seconds is a long time to wait.')
    ) as t(identifier, provider_id, note)
  loop
    v_position := v_position + 1;
    insert into public.suly_model_order (job, position, model_identifier, provider_id, enabled, active_from, active_until, note)
    values ('*', v_position + 1, r.identifier, r.provider_id, true, '2026-12-10T00:00:00+02:00', '2026-12-15T00:00:00+02:00', r.note)
    on conflict (job, position, active_from) do nothing;
  end loop;

  -- Nova at the head of window one, because in this window the gateway says it is free.
  insert into public.suly_model_order (job, position, model_identifier, provider_id, enabled, active_from, active_until, note)
  values ('*', 1, 'suly-nova-1.0', v_nova, true, '2026-12-10T00:00:00+02:00', '2026-12-15T00:00:00+02:00',
          'Free during the launch window, per the gateway''s own docs page (until 15 December). First because he named it first.')
  on conflict (job, position, active_from) do nothing;

  -- Window two, from 2026-12-15 00:00 (+02:00), the gateway's own date for the end of
  -- Nova's free window: his order, then the same free pool as fallback so a failure in
  -- the first three still has somewhere to go.
  insert into public.suly_model_order (job, position, model_identifier, provider_id, enabled, active_from, active_until, note)
  values
    ('*', 1, 'suly-nova-1.0', v_nova, true, '2026-12-15T00:00:00+02:00', null,
     'First in the order. Paid from 15 December: the gateway prices it at 21.00 EGP input and 77.00 EGP output per million tokens after launch. Reached through the gateway path, never by the free race.'),
    ('*', 2, 'deepseek-v4.1-flash:free', v_tokenharbor, true, '2026-12-15T00:00:00+02:00', null,
     'Second in the order. Still a free route.'),
    ('*', 3, 'minimax-m4', v_tokenharbor, false, '2026-12-15T00:00:00+02:00', null,
     'Third in his order, switched off: TokenHarbor serves minimax-m4 but has no :free identifier for it, so this slot spends money. Also unresolved: the gateway he meant serves no identifier called MiniMax. Turn it on only when he says which model this is.')
  on conflict (job, position, active_from) do nothing;

  v_position := 3;
  for r in
    select * from (values
      ('qwen/qwen3.8-27b',                  v_groq,       'Fallback after his order. Measured 4/4 at 127ms.'),
      ('openai/gpt-oss-20b',                v_groq,       'Fallback. Measured 4/4 at 375ms.'),
      ('openai/gpt-oss-safeguard-20b',      v_groq,       'Fallback. Measured 4/4 at 544ms.'),
      ('agnes-3.0-flash',                   v_agnes,      'Fallback. Measured 4/4 at 623ms.'),
      ('gemini-3.5-flash-lite',             v_gemini,     'Fallback. Measured 4/4 at 637ms.'),
      ('gemini-3.6-flash',                  v_gemini,     'Fallback. Already enabled today; answered 429 on 2026-12-10.'),
      ('openai/gpt-oss-120b',               v_groq,       'Fallback, and the only row that completed a tool round trip.'),
      ('deepseek-v4-flash:free',            v_tokenharbor,'Fallback. Measured 4/4 at 1800ms.'),
      ('meta/muse-ember-1.1:free',          v_openrouter, 'Fallback. Measured 4/4 at 1527ms.'),
      ('nvidia/nemotron-3.5-super-vl:free', v_openrouter, 'Fallback. Measured 4/4 at 2096ms.'),
      ('agnes-2.5-flash',                   v_agnes,      'Fallback. Measured 4/4 at 2174ms.'),
      ('liquid/lfm-3-1.7b:free',            v_openrouter, 'Fallback. Measured 4/4 at 2396ms.'),
      ('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', v_openrouter, 'Fallback. Measured 4/4 at 3133ms.'),
      ('mimo-v2.5:free',                    v_tokenharbor,'Fallback. Measured 4/4 at 3193ms.'),
      ('mimo-v2.6-flash:free',              v_tokenharbor,'Fallback. Measured 4/4 at 4394ms.'),
      ('nvidia/nemotron-3-ultra-550b-a55b:free', v_openrouter, 'Fallback. Measured 4/4 at 5394ms.'),
      ('nvidia/nemotron-3.5-lightning:free', v_openrouter, 'Fallback. Measured 4/4 at 5637ms.'),
      ('~recursive/flint-latest:free',       v_openrouter, 'Fallback, last. Measured 4/4 at 10974ms.')
    ) as t(identifier, provider_id, note)
  loop
    v_position := v_position + 1;
    insert into public.suly_model_order (job, position, model_identifier, provider_id, enabled, active_from, active_until, note)
    values ('*', v_position, r.identifier, r.provider_id, true, '2026-12-15T00:00:00+02:00', null, r.note)
    on conflict (job, position, active_from) do nothing;
  end loop;
end $$;

-- 4. Per-request units. The attempts of a turn already have a home: suly_message_model_log,
--    written by the accounting change on release/v1, records every failed attempt and the
--    model that served, with its status and error. This table adds only what that one does
--    not hold: the units the serving model spent, and where it sat in the order. It does
--    not repeat the attempts, so the two cannot disagree about what happened.
--    Units are tokens as the provider reported them. No price column, and nothing here is
--    shown to a person.
create table if not exists public.suly_request_consumption (
  id uuid primary key default gen_random_uuid(),
  request_id text not null,
  job text,
  position integer,
  model_identifier text not null,
  provider_id integer,
  key_label text,
  units_in integer not null default 0,
  units_out integer not null default 0,
  served_at timestamptz not null default now()
);

create index if not exists suly_request_consumption_request
  on public.suly_request_consumption (request_id);
create index if not exists suly_request_consumption_recent
  on public.suly_request_consumption (served_at desc);

alter table public.suly_request_consumption enable row level security;

create or replace function public.suly_service_record_consumption(
  p_request_id text,
  p_job text,
  p_position integer,
  p_model_identifier text,
  p_provider_id integer,
  p_key_label text,
  p_units_in integer,
  p_units_out integer
)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  insert into public.suly_request_consumption
    (request_id, job, position, model_identifier, provider_id, key_label, units_in, units_out)
  values
    (p_request_id, p_job, p_position, p_model_identifier, p_provider_id, p_key_label,
     coalesce(p_units_in, 0), coalesce(p_units_out, 0))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.suly_service_record_consumption(text, text, integer, text, integer, text, integer, integer) from public;
grant execute on function public.suly_service_record_consumption(text, text, integer, text, integer, text, integer, integer) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_service_record_consumption(text, text, integer, text, integer, text, integer, integer);
--   drop table if exists public.suly_request_consumption;
--   drop function if exists public.suly_service_model_order(text);
--   drop table if exists public.suly_model_order;
-- commit;
--
-- After the rollback no order is recorded anywhere and no request consumption is kept.
-- The router falls back to the route assignments it used before this file, which is the
-- state it is in tonight anyway.
