-- Rollback for 20261215030000_answer_cache_is_gone.
--
-- Restores the four answer-cache functions exactly as 20261210120000_answer_cache wrote them, by
-- re-running that migration's own body: every statement in it is `create or replace` or
-- `if not exists`, so it is safe on the schema as it stands. It does NOT restore the answers that
-- were deleted - they were the cache and cannot be reconstructed - and it does not by itself make
-- the running code use them again, because the code that called them left the tree in ai-router
-- v365. Apply only if the removal has to be undone, and pair it with a code rollback to v364.

-- ============================================================
-- Answer cache: one cache in front of every text-model call.
--
-- The owner's order (Dec 10 02:11): "a full cache for the entire app, cache in
-- front of the models, a cache that saves requests, saves consumption."
--
-- What this adds, in one place:
--   1. suly_answer_cache_lookup  -- an exact answer for THIS account, or nothing
--   2. suly_answer_cache_store   -- store an answer for THIS account only
--   3. suly_answer_cache_hit     -- count a served answer
--   4. suly_answer_cache_purge   -- drop expired entries
--   5. ai_cache_events           -- one row per lookup/store/skip, for measurement
--   6. ai_cache_savings          -- the view the numbers are read from
--
-- The entries themselves live in ai_response_cache (013_global_infrastructure)
-- with scope = 'user' and a non-null user_id, so the existing per-account unique
-- index (feature_key, user_id, prompt_hash) is what makes a second store an
-- update instead of a duplicate. No new entry table: one storage, one lookup
-- path, and the semantic layer already built on it keeps working.
--
-- The hard rule this file enforces, not just documents:
--   * every lookup names one user id and can only ever return that user's row
--     (scope = 'user' and c.user_id = p_user_id); there is no global branch here
--   * an entry written by a turn that ran a tool (metadata.tools_ran = true) is
--     never returned, so a side effect can never be replayed from the cache
--   * rows are service_role only; a signed-in client cannot read another
--     account's answer, or its own cache, by browsing the table
--
-- The migration is additive and non-destructive: no table, column or row that
-- existed before is dropped or rewritten.
-- ============================================================
begin;

-- ------------------------------------------------------------
-- 1) Measurement: one row per cache decision.
--    Without this the cache cannot be defended: requests avoided and tokens
--    saved are read from here, against the one measured figure we have,
--    2545 input tokens per agent step.
-- ------------------------------------------------------------
create table if not exists public.ai_cache_events (
  id bigserial primary key,
  user_id uuid not null,
  layer text not null check (layer in ('exact', 'semantic', 'plan')),
  outcome text not null check (outcome in ('hit', 'miss', 'skip', 'store')),
  reason text,
  feature_key text,
  mode text,
  model_identifier text,
  tokens_avoided integer not null default 0 check (tokens_avoided >= 0),
  latency_ms integer,
  created_at timestamptz not null default now()
);

create index if not exists ai_cache_events_created_idx
  on public.ai_cache_events (created_at desc);
create index if not exists ai_cache_events_user_created_idx
  on public.ai_cache_events (user_id, created_at desc);

alter table public.ai_cache_events enable row level security;
revoke all on table public.ai_cache_events from public, anon, authenticated;
grant all on table public.ai_cache_events to service_role;
drop policy if exists ai_cache_events_deny_client on public.ai_cache_events;
create policy ai_cache_events_deny_client
  on public.ai_cache_events
  for all
  to anon, authenticated
  using (false)
  with check (false);

-- ------------------------------------------------------------
-- 2) Lookup: the answer this account already got for this exact question.
--    Returns at most one row, and only when the surrounding context matches.
-- ------------------------------------------------------------
create or replace function public.suly_answer_cache_lookup(
  p_user_id uuid,
  p_feature_key text,
  p_prompt_hash text,
  p_context_hash text default null
)
returns table (
  id uuid,
  response_text text,
  model_identifier text,
  provider_type text,
  metadata jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_prompt_hash is null or length(p_prompt_hash) < 16 then
    return;
  end if;
  return query
    select c.id,
           c.response_text,
           c.model_identifier,
           c.provider_type,
           c.metadata,
           c.created_at
    from public.ai_response_cache as c
    where c.scope = 'user'
      and c.user_id = p_user_id
      and c.feature_key = coalesce(nullif(trim(p_feature_key), ''), 'general')
      and c.prompt_hash = p_prompt_hash
      and (c.expires_at is null or c.expires_at > now())
      -- A turn that changed something is never served from the cache.
      and coalesce(c.metadata ->> 'tools_ran', 'false') = 'false'
      and (
        p_context_hash is null
        or c.context_hash is null
        or c.context_hash = p_context_hash
      )
    order by c.updated_at desc
    limit 1;
end;
$$;

-- ------------------------------------------------------------
-- 3) Store: one answer, one account. A repeat store updates in place.
-- ------------------------------------------------------------
create or replace function public.suly_answer_cache_store(
  p_user_id uuid,
  p_feature_key text,
  p_prompt_hash text,
  p_context_hash text,
  p_prompt_text text,
  p_response_text text,
  p_model_identifier text default null,
  p_provider_type text default null,
  p_ttl_seconds integer default 86400,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_expires timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'answer cache is per account and needs a user id' using errcode = '22023';
  end if;
  if p_prompt_hash is null or length(p_prompt_hash) < 16
     or p_prompt_text is null
     or p_response_text is null
     or length(trim(p_response_text)) = 0 then
    raise exception 'invalid cache entry' using errcode = '22023';
  end if;
  -- Belt and braces: the table refuses a global row with a user id, and this
  -- function only ever writes scope = 'user'.
  if coalesce(p_metadata ->> 'tools_ran', 'false') <> 'false' then
    raise exception 'a turn that ran a tool is never cached' using errcode = '22023';
  end if;
  v_expires := case
    when p_ttl_seconds is null or p_ttl_seconds <= 0 then null
    else now() + make_interval(secs => least(p_ttl_seconds, 2592000))
  end;

  insert into public.ai_response_cache (
    feature_key, scope, user_id, prompt_text, prompt_hash, context_hash,
    response_text, embedding, model_identifier, provider_type, routing_group,
    language, expires_at, metadata
  ) values (
    coalesce(nullif(trim(p_feature_key), ''), 'general'), 'user', p_user_id,
    left(p_prompt_text, 8000), p_prompt_hash, p_context_hash,
    p_response_text, null, p_model_identifier, p_provider_type, null,
    null, v_expires, coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (feature_key, user_id, prompt_hash) where scope = 'user'
  do update set
    response_text = excluded.response_text,
    context_hash = excluded.context_hash,
    model_identifier = excluded.model_identifier,
    provider_type = excluded.provider_type,
    expires_at = excluded.expires_at,
    metadata = excluded.metadata,
    hit_count = 0,
    last_hit_at = null,
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- 4) Hit: count it, so a served answer is visible in the numbers.
-- ------------------------------------------------------------
create or replace function public.suly_answer_cache_hit(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_hits integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  update public.ai_response_cache
  set hit_count = hit_count + 1,
      last_hit_at = now()
  where id = p_id
    and scope = 'user'
  returning hit_count into v_hits;
  return coalesce(v_hits, 0);
end;
$$;

-- ------------------------------------------------------------
-- 5) Purge expired entries. Safe to run on a schedule.
-- ------------------------------------------------------------
create or replace function public.suly_answer_cache_purge()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_removed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  delete from public.ai_response_cache
  where scope = 'user'
    and expires_at is not null
    and expires_at <= now();
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

-- ------------------------------------------------------------
-- 6) The numbers, in the units the consumption work already uses.
-- ------------------------------------------------------------
create or replace view public.ai_cache_savings
with (security_invoker = true) as
select
  date_trunc('day', created_at) as day,
  layer,
  mode,
  count(*) filter (where outcome = 'hit') as requests_avoided,
  count(*) filter (where outcome = 'miss') as misses,
  count(*) filter (where outcome = 'skip') as skips,
  count(*) filter (where outcome = 'store') as stored,
  coalesce(sum(tokens_avoided) filter (where outcome = 'hit'), 0) as tokens_saved,
  round(
    coalesce(sum(tokens_avoided) filter (where outcome = 'hit'), 0)::numeric / 2545,
    2
  ) as agent_steps_equivalent
from public.ai_cache_events
group by 1, 2, 3;

revoke all on table public.ai_cache_savings from public, anon, authenticated;
grant select on table public.ai_cache_savings to service_role;

revoke all on function public.suly_answer_cache_lookup(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.suly_answer_cache_store(uuid, text, text, text, text, text, text, text, integer, jsonb) from public, anon, authenticated;
revoke all on function public.suly_answer_cache_hit(uuid) from public, anon, authenticated;
revoke all on function public.suly_answer_cache_purge() from public, anon, authenticated;
grant execute on function public.suly_answer_cache_lookup(uuid, text, text, text) to service_role;
grant execute on function public.suly_answer_cache_store(uuid, text, text, text, text, text, text, text, integer, jsonb) to service_role;
grant execute on function public.suly_answer_cache_hit(uuid) to service_role;
grant execute on function public.suly_answer_cache_purge() to service_role;

commit;

-- ------------------------------------------------------------
-- Rollback (safe: no pre-existing object is touched)
--   drop view if exists public.ai_cache_savings;
--   drop function if exists public.suly_answer_cache_purge();
--   drop function if exists public.suly_answer_cache_hit(uuid);
--   drop function if exists public.suly_answer_cache_store(uuid, text, text, text, text, text, text, text, integer, jsonb);
--   drop function if exists public.suly_answer_cache_lookup(uuid, text, text, text);
--   drop table if exists public.ai_cache_events;
--   -- entries written by the cache: delete from public.ai_response_cache where scope = 'user' and metadata ? 'cache_version';
-- ------------------------------------------------------------
