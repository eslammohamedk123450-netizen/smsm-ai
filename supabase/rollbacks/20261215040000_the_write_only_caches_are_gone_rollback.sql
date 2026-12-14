-- Rollback for 20261215040000_the_write_only_caches_are_gone.
--
-- Recreates the quick-reply table and its two functions from 039 verbatim, and the five semantic
-- cache functions verbatim from 013_global_infrastructure. It does not restore the rows: they were
-- caches, and the code that wrote them left the tree in ai-router v366. Pair with a code rollback
-- to v365 if the removal itself has to be undone.

-- quick-replies-cache: exact-form repeated chit-chat and previously answered
-- questions, served with zero model calls and zero credit spend.

begin;

create table if not exists public.suly_quick_replies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_norm text not null check (char_length(question_norm) between 1 and 160),
  question text not null check (char_length(question) between 1 and 160),
  answer text not null check (char_length(answer) between 1 and 700),
  hits integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  unique (user_id, question_norm)
);

create index if not exists suly_quick_replies_expiry_idx
  on public.suly_quick_replies (expires_at);

alter table public.suly_quick_replies enable row level security;

drop policy if exists suly_quick_replies_owner_all on public.suly_quick_replies;
create policy suly_quick_replies_owner_all on public.suly_quick_replies
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on table public.suly_quick_replies from anon;
grant select, insert, update, delete on public.suly_quick_replies to authenticated;
grant all on table public.suly_quick_replies to service_role;

-- Lookup returns the stored answer for an identical normalized question, or
-- null when absent/expired. Intended for the service-role router.
create or replace function public.suly_quick_reply_lookup(
  p_user_id uuid,
  p_question_norm text
)
returns text
language sql
security definer
set search_path = public
as $$
  select answer
  from public.suly_quick_replies
  where user_id = p_user_id
    and question_norm = left(p_question_norm, 160)
    and expires_at > now()
  limit 1;
$$;

-- Upsert keeps the freshest answer for the same normalized question.
create or replace function public.suly_quick_reply_store(
  p_user_id uuid,
  p_question_norm text,
  p_question text,
  p_answer text,
  p_ttl_seconds integer default 86400
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.suly_quick_replies
    (user_id, question_norm, question, answer, expires_at)
  values (
    p_user_id,
    left(p_question_norm, 160),
    left(p_question, 160),
    left(p_answer, 700),
    now() + make_interval(secs => greatest(60, least(p_ttl_seconds, 604800)))
  )
  on conflict (user_id, question_norm) do update
    set question = excluded.question,
        answer = excluded.answer,
        expires_at = excluded.expires_at,
        updated_at = now();
end;
$$;

revoke all on function public.suly_quick_reply_lookup(uuid, text) from public, anon;
revoke all on function public.suly_quick_reply_store(uuid, text, text, text, integer) from public, anon;
grant execute on function public.suly_quick_reply_lookup(uuid, text) to authenticated, service_role;
grant execute on function public.suly_quick_reply_store(uuid, text, text, text, integer) to authenticated, service_role;

commit;


-- The semantic cache functions, lifted from 013_global_infrastructure.

create or replace function public.suly_semantic_cache_lookup(
  p_feature_key text,
  p_embedding public.vector,
  p_user_id uuid default null,
  p_match_threshold double precision default 0.93,
  p_match_count integer default 3,
  p_include_global boolean default true
)
returns table (
  id uuid,
  response_text text,
  similarity double precision,
  model_identifier text,
  provider_type text,
  routing_group text,
  cache_scope text,
  hit_count integer,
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
  if p_embedding is null then
    return;
  end if;
  return query
    select
      c.id,
      c.response_text,
      (1 - (c.embedding <=> p_embedding))::double precision as similarity,
      c.model_identifier,
      c.provider_type,
      c.routing_group,
      c.scope,
      c.hit_count,
      c.created_at
    from public.ai_response_cache as c
    where c.feature_key = coalesce(nullif(trim(p_feature_key), ''), 'general')
      and c.embedding is not null
      and (c.expires_at is null or c.expires_at > now())
      and (
        (p_include_global and c.scope = 'global')
        or (p_user_id is not null and c.scope = 'user' and c.user_id = p_user_id)
      )
      and 1 - (c.embedding <=> p_embedding) >= least(greatest(coalesce(p_match_threshold, 0.93), 0), 1)
    order by c.embedding <=> p_embedding
    limit least(greatest(coalesce(p_match_count, 3), 1), 20);
end;
$$;

create or replace function public.suly_semantic_cache_store(
  p_feature_key text,
  p_scope text,
  p_user_id uuid,
  p_prompt_text text,
  p_prompt_hash text,
  p_response_text text,
  p_embedding public.vector,
  p_model_identifier text default null,
  p_provider_type text default null,
  p_routing_group text default null,
  p_context_hash text default null,
  p_language text default null,
  p_ttl_seconds integer default 604800,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_scope text := case when p_scope = 'user' then 'user' else 'global' end;
  v_expires timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_prompt_hash is null or length(p_prompt_hash) < 16 or p_prompt_text is null
    or p_response_text is null or length(trim(p_response_text)) = 0 then
    raise exception 'invalid cache entry' using errcode = '22023';
  end if;
  if v_scope = 'user' and p_user_id is null then
    raise exception 'user scope requires a user id' using errcode = '22023';
  end if;
  v_expires := case
    when p_ttl_seconds is null or p_ttl_seconds <= 0 then null
    else now() + make_interval(secs => least(p_ttl_seconds, 2592000))
  end;
  if v_scope = 'global' then
    insert into public.ai_response_cache (
      feature_key, scope, user_id, prompt_text, prompt_hash, context_hash,
      response_text, embedding, model_identifier, provider_type, routing_group,
      language, expires_at, metadata
    ) values (
      coalesce(nullif(trim(p_feature_key), ''), 'general'), 'global', null,
      left(p_prompt_text, 8000), p_prompt_hash, p_context_hash,
      p_response_text, p_embedding, p_model_identifier, p_provider_type, p_routing_group,
      p_language, v_expires, coalesce(p_metadata, '{}'::jsonb)
    )
    on conflict (feature_key, prompt_hash) where scope = 'global'
    do update set
      response_text = excluded.response_text,
      embedding = coalesce(excluded.embedding, public.ai_response_cache.embedding),
      context_hash = excluded.context_hash,
      model_identifier = excluded.model_identifier,
      provider_type = excluded.provider_type,
      routing_group = excluded.routing_group,
      language = excluded.language,
      expires_at = excluded.expires_at,
      metadata = excluded.metadata,
      hit_count = 0,
      last_hit_at = null,
      updated_at = now()
    returning id into v_id;
  else
    insert into public.ai_response_cache (
      feature_key, scope, user_id, prompt_text, prompt_hash, context_hash,
      response_text, embedding, model_identifier, provider_type, routing_group,
      language, expires_at, metadata
    ) values (
      coalesce(nullif(trim(p_feature_key), ''), 'general'), 'user', p_user_id,
      left(p_prompt_text, 8000), p_prompt_hash, p_context_hash,
      p_response_text, p_embedding, p_model_identifier, p_provider_type, p_routing_group,
      p_language, v_expires, coalesce(p_metadata, '{}'::jsonb)
    )
    on conflict (feature_key, user_id, prompt_hash) where scope = 'user'
    do update set
      response_text = excluded.response_text,
      embedding = coalesce(excluded.embedding, public.ai_response_cache.embedding),
      context_hash = excluded.context_hash,
      model_identifier = excluded.model_identifier,
      provider_type = excluded.provider_type,
      routing_group = excluded.routing_group,
      language = excluded.language,
      expires_at = excluded.expires_at,
      metadata = excluded.metadata,
      hit_count = 0,
      last_hit_at = null,
      updated_at = now()
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.suly_semantic_cache_hit(p_id uuid)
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
  set hit_count = hit_count + 1, last_hit_at = now()
  where id = p_id
  returning hit_count into v_hits;
  return coalesce(v_hits, 0);
end;
$$;

create or replace function public.suly_semantic_cache_stats(p_feature_key text default null)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'entries', count(*),
    'total_hits', coalesce(sum(hit_count), 0),
    'expired', count(*) filter (where expires_at is not null and expires_at <= now())
  )
  from public.ai_response_cache
  where p_feature_key is null or feature_key = p_feature_key;
$$;

create or replace function public.suly_semantic_cache_purge(
  p_feature_key text default null,
  p_expired_only boolean default true
)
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
  where (p_feature_key is null or feature_key = p_feature_key)
    and (not coalesce(p_expired_only, true) or (expires_at is not null and expires_at <= now()));
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;
