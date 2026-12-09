-- Tiered memory and task state for the agent loop.
--
-- Memory stops being one pile: every row carries the tier the loop's own rules decided
-- (episode, fact, preference, candidate), where it came from, and whether it is confirmed. Task
-- state gets its own table so "what is done, what is open, what is waiting on him" survives a turn
-- instead of having to be recovered from the transcript.
--
-- Nothing here leaves the user's own store: every row is keyed by user_id with owner-only RLS, and
-- the search function takes the user explicitly because it is called with the service role.

begin;

-- 1. Tiers on the existing memory table. Existing rows are episodes: they were written from turns.
alter table public.agent_memories
  add column if not exists tier text not null default 'episode',
  add column if not exists source text,
  add column if not exists scope text,
  add column if not exists confirmed boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'agent_memories_tier_check'
  ) then
    alter table public.agent_memories
      add constraint agent_memories_tier_check
      check (tier in ('episode', 'fact', 'preference', 'candidate'));
  end if;
end $$;

create index if not exists agent_memories_owner_tier_idx
  on public.agent_memories (user_id, tier, created_at desc);

-- The tiered read. Same shape as the existing service-side overload, with the tiers the caller may
-- trust, and the fields a prompt needs to show where a line came from.
create or replace function public.get_relevant_memories_tiered(
  p_user_id uuid,
  query_embedding public.vector,
  p_tiers text[] default null,
  match_count integer default 5
)
returns table (
  id uuid,
  content text,
  tier text,
  source text,
  scope text,
  confirmed boolean,
  similarity double precision
)
language sql
stable
security definer
set search_path = public
as $$
  select
    am.id,
    am.content,
    am.tier,
    am.source,
    am.scope,
    am.confirmed,
    (1 - (am.embedding <=> query_embedding))::double precision as similarity
  from public.agent_memories as am
  where am.user_id = p_user_id
    and am.embedding is not null
    and (p_tiers is null or am.tier = any(p_tiers))
  order by am.embedding <=> query_embedding
  limit least(greatest(coalesce(match_count, 5), 1), 50);
$$;

revoke all on function public.get_relevant_memories_tiered(uuid, public.vector, text[], integer) from public, anon;
grant execute on function public.get_relevant_memories_tiered(uuid, public.vector, text[], integer) to service_role;

-- 2. Task state: one row per piece of work, per user.
create table if not exists public.agent_task_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null check (item_id ~ '^[a-z0-9-]{4,40}$'),
  outcome text not null check (char_length(trim(outcome)) between 1 and 400),
  state text not null check (state in ('done', 'open', 'waiting_on_user', 'failed')),
  evidence text,
  waiting_for text,
  due_at timestamptz,
  turn_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

create index if not exists agent_task_state_owner_state_idx
  on public.agent_task_state (user_id, state, due_at nulls last, updated_at desc);

alter table public.agent_task_state enable row level security;

drop policy if exists agent_task_state_owner_select on public.agent_task_state;
create policy agent_task_state_owner_select on public.agent_task_state
  for select using (auth.uid() = user_id);

drop policy if exists agent_task_state_owner_insert on public.agent_task_state;
create policy agent_task_state_owner_insert on public.agent_task_state
  for insert with check (auth.uid() = user_id);

drop policy if exists agent_task_state_owner_update on public.agent_task_state;
create policy agent_task_state_owner_update on public.agent_task_state
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists agent_task_state_owner_delete on public.agent_task_state;
create policy agent_task_state_owner_delete on public.agent_task_state
  for delete using (auth.uid() = user_id);

-- The reminder path reads due items for one user with the service role, so it gets a function too
-- rather than a table grant.
create or replace function public.agent_due_task_state(p_user_id uuid, p_now timestamptz default now())
returns table (item_id text, outcome text, state text, due_at timestamptz, waiting_for text)
language sql
stable
security definer
set search_path = public
as $$
  select s.item_id, s.outcome, s.state, s.due_at, s.waiting_for
  from public.agent_task_state as s
  where s.user_id = p_user_id
    and s.state in ('open', 'waiting_on_user')
    and s.due_at is not null
    and s.due_at <= p_now
  order by s.due_at asc
  limit 50;
$$;

revoke all on function public.agent_due_task_state(uuid, timestamptz) from public, anon;
grant execute on function public.agent_due_task_state(uuid, timestamptz) to service_role;

commit;
