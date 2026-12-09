-- Multi-agent teams for SULY Agent.
--
-- A team is a user-owned set of named agents ("personalities") that share one
-- task and one credit hold. It does not add a second execution runtime: members
-- still run the central ai-router loop with the same tool registry and the same
-- credit ledger. What this migration adds is the part that stops them stepping
-- on each other:
--
--   * a claim table, so a unit of work has exactly one owner at a time;
--   * an append-only board, which is the audit trail and the activity feed;
--   * one budget row per run, settled through the existing credit hold.
--
-- Additive only. No existing table, row, policy or RPC is modified.
--
-- Design: docs/architecture/agent-teams.md

begin;

-- 1. Teams -----------------------------------------------------------------

create table if not exists public.agent_teams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists agent_teams_user_idx
  on public.agent_teams (user_id, updated_at desc);

-- 2. Members ("personalities") ---------------------------------------------

create table if not exists public.agent_team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.agent_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  role text not null default 'specialist' check (role in ('coordinator', 'specialist')),
  personality text not null default '' check (char_length(personality) <= 8000),
  default_job text not null default '' check (char_length(default_job) <= 400),
  -- The unit of work this member owns. Unique per team, so "two agents doing
  -- the same job" is a planning error the database itself refuses to store.
  job_key text not null check (job_key ~ '^[a-z0-9][a-z0-9_.-]{0,60}$'),
  skills jsonb not null default '[]'::jsonb,
  tool_scopes jsonb not null default '[]'::jsonb,
  max_calls_per_run integer not null default 3 check (max_calls_per_run between 1 and 20),
  is_active boolean not null default true,
  -- Optional template the personality was created from (admin-owned catalog).
  registry_id uuid references public.agent_registry(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (team_id, job_key)
);

create index if not exists agent_team_members_user_idx
  on public.agent_team_members (user_id, team_id);

-- 3. Runs ------------------------------------------------------------------
-- One run is one task given to the team. The run id is also the credit hold's
-- task id, so a run settles through finalize_credits like any other request.

create table if not exists public.agent_team_runs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.agent_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.suly_conversations(id) on delete set null,
  request_id uuid,
  task text not null check (char_length(trim(task)) between 1 and 4000),
  status text not null default 'running'
    check (status in ('running', 'completed', 'partial', 'failed', 'cancelled')),
  budget_calls integer not null default 0 check (budget_calls >= 0),
  spent_calls integer not null default 0 check (spent_calls >= 0),
  result jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint agent_team_runs_spend_within_budget check (spent_calls <= budget_calls)
);

create index if not exists agent_team_runs_user_idx
  on public.agent_team_runs (user_id, created_at desc);
create index if not exists agent_team_runs_team_idx
  on public.agent_team_runs (team_id, created_at desc);

-- 4. Claims ----------------------------------------------------------------
-- Mutable by design: a claim is a lease, and a dead member's lease has to be
-- reclaimable. The board below stays append-only.

create table if not exists public.agent_team_claims (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_team_runs(id) on delete cascade,
  slot_key text not null,
  member_id uuid not null references public.agent_team_members(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'completed', 'failed', 'released', 'expired')),
  attempt integer not null default 1 check (attempt between 1 and 10),
  lease_until timestamptz not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- One live claim per slot: this index, not a prompt, is what makes duplicate
-- work impossible.
create unique index if not exists agent_team_claims_live_slot_uidx
  on public.agent_team_claims (run_id, slot_key) where status = 'active';
-- One live slot per member: an agent works one job at a time.
create unique index if not exists agent_team_claims_live_member_uidx
  on public.agent_team_claims (run_id, member_id) where status = 'active';

create index if not exists agent_team_claims_expiry_idx
  on public.agent_team_claims (lease_until) where status = 'active';

-- 5. Board -----------------------------------------------------------------
-- Append-only. Every row names its owner, so the same table answers "who did
-- what" for the user and "who claimed this" for the coordinator.

create table if not exists public.agent_team_board (
  id bigserial primary key,
  run_id uuid not null references public.agent_team_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('run', 'claim', 'result', 'note', 'handoff', 'conflict', 'failed', 'released')),
  slot_key text,
  member_id uuid references public.agent_team_members(id) on delete set null,
  summary text not null default '' check (char_length(summary) <= 400),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists agent_team_board_run_idx
  on public.agent_team_board (run_id, id);
create index if not exists agent_team_board_user_idx
  on public.agent_team_board (user_id, created_at desc);

-- 6. Access ----------------------------------------------------------------
-- The app may create its own teams and personalities and read its own runs.
-- Every write that affects execution goes through a service-role RPC.

alter table public.agent_teams enable row level security;
alter table public.agent_team_members enable row level security;
alter table public.agent_team_runs enable row level security;
alter table public.agent_team_claims enable row level security;
alter table public.agent_team_board enable row level security;

drop policy if exists agent_teams_owner_all on public.agent_teams;
create policy agent_teams_owner_all on public.agent_teams
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists agent_team_members_owner_all on public.agent_team_members;
create policy agent_team_members_owner_all on public.agent_team_members
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.agent_teams t
       where t.id = agent_team_members.team_id and t.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.agent_teams t
       where t.id = agent_team_members.team_id and t.user_id = auth.uid()
    )
  );

drop policy if exists agent_team_runs_owner_read on public.agent_team_runs;
create policy agent_team_runs_owner_read on public.agent_team_runs
  for select to authenticated using (user_id = auth.uid());

drop policy if exists agent_team_board_owner_read on public.agent_team_board;
create policy agent_team_board_owner_read on public.agent_team_board
  for select to authenticated using (user_id = auth.uid());

-- Claims are execution state, not user data. No client policy at all.
revoke all on public.agent_teams, public.agent_team_members, public.agent_team_runs,
  public.agent_team_claims, public.agent_team_board from anon;
grant select, insert, update, delete on public.agent_teams to authenticated;
grant select, insert, update, delete on public.agent_team_members to authenticated;
grant select on public.agent_team_runs to authenticated;
grant select on public.agent_team_board to authenticated;
grant all on public.agent_teams, public.agent_team_members, public.agent_team_runs,
  public.agent_team_claims, public.agent_team_board to service_role;
grant usage, select on sequence public.agent_team_board_id_seq to service_role;

-- 7. Run lifecycle ---------------------------------------------------------

create or replace function public.open_agent_team_run(
  p_run_id uuid,
  p_user_id uuid,
  p_team_id uuid,
  p_task text,
  p_budget_calls integer,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team public.agent_teams%rowtype;
  v_run public.agent_team_runs%rowtype;
  v_budget integer := greatest(0, least(coalesce(p_budget_calls, 0), 200));
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_user_id is null or p_team_id is null then
    raise exception 'invalid run parameters' using errcode = '22023';
  end if;

  select * into v_team from public.agent_teams
   where id = p_team_id and user_id = p_user_id;
  if not found then
    raise exception 'team_not_owned' using errcode = '42501';
  end if;

  insert into public.agent_team_runs (id, team_id, user_id, conversation_id, task, status, budget_calls)
  values (p_run_id, p_team_id, p_user_id, p_conversation_id, trim(p_task), 'running', v_budget)
  on conflict (id) do nothing
  returning * into v_run;

  if v_run.id is null then
    return jsonb_build_object('ok', true, 'already_open', true, 'run_id', p_run_id);
  end if;

  insert into public.agent_team_board (run_id, user_id, kind, summary, payload)
  values (p_run_id, p_user_id, 'run', 'run opened',
    jsonb_build_object('team_id', p_team_id, 'budget_calls', v_budget));

  return jsonb_build_object('ok', true, 'run_id', p_run_id, 'budget_calls', v_budget);
end;
$$;

-- 8. Claims ----------------------------------------------------------------

create or replace function public.claim_agent_team_slot(
  p_run_id uuid,
  p_user_id uuid,
  p_team_id uuid,
  p_slot_key text,
  p_member_id uuid,
  p_lease_seconds integer default 90
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.agent_team_runs%rowtype;
  v_member public.agent_team_members%rowtype;
  v_lease integer := greatest(15, least(coalesce(p_lease_seconds, 90), 900));
  v_claim public.agent_team_claims%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  -- Lock the run so two workers cannot claim the same slot in the same tick.
  select * into v_run from public.agent_team_runs
   where id = p_run_id and user_id = p_user_id and team_id = p_team_id
   for update;
  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'unknown_run');
  end if;
  if v_run.status <> 'running' then
    return jsonb_build_object('claimed', false, 'reason', 'run_closed');
  end if;

  -- The member must belong to this team and must own this job.
  select * into v_member from public.agent_team_members
   where id = p_member_id and team_id = p_team_id and user_id = p_user_id and is_active;
  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'out_of_scope');
  end if;
  if v_member.job_key <> p_slot_key then
    return jsonb_build_object('claimed', false, 'reason', 'out_of_scope');
  end if;

  -- A crashed member's lease has to expire before the slot is free again.
  update public.agent_team_claims
     set status = 'expired', closed_at = now()
   where run_id = p_run_id and status = 'active' and lease_until <= now();

  if exists (
    select 1 from public.agent_team_claims
     where run_id = p_run_id and member_id = p_member_id and status = 'active'
  ) then
    return jsonb_build_object('claimed', false, 'reason', 'member_busy');
  end if;

  insert into public.agent_team_claims (run_id, slot_key, member_id, lease_until)
  values (p_run_id, p_slot_key, p_member_id, now() + make_interval(secs => v_lease))
  on conflict do nothing
  returning * into v_claim;

  if v_claim.id is null then
    return jsonb_build_object('claimed', false, 'reason', 'taken');
  end if;

  insert into public.agent_team_board (run_id, user_id, kind, slot_key, member_id, summary)
  values (p_run_id, p_user_id, 'claim', p_slot_key, p_member_id, 'claimed ' || p_slot_key);

  return jsonb_build_object('claimed', true, 'claim_id', v_claim.id, 'attempt', v_claim.attempt);
end;
$$;

create or replace function public.close_agent_team_claim(
  p_run_id uuid,
  p_claim_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.agent_team_claims%rowtype;
  v_run public.agent_team_runs%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('completed', 'failed', 'released') then
    raise exception 'invalid claim status' using errcode = '22023';
  end if;

  select * into v_claim from public.agent_team_claims
   where id = p_claim_id and run_id = p_run_id and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('ok', true, 'already_closed', true);
  end if;

  update public.agent_team_claims
     set status = p_status, closed_at = now()
   where id = p_claim_id;

  select * into v_run from public.agent_team_runs where id = p_run_id;

  insert into public.agent_team_board (run_id, user_id, kind, slot_key, member_id, summary)
  values (p_run_id, v_run.user_id,
    case when p_status = 'failed' then 'failed' else 'released' end,
    v_claim.slot_key, v_claim.member_id, 'claim ' || p_status);

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

-- 9. Board and spend -------------------------------------------------------

create or replace function public.post_agent_team_board(
  p_run_id uuid,
  p_user_id uuid,
  p_kind text,
  p_slot_key text,
  p_member_id uuid,
  p_summary text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.agent_team_board%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.agent_team_runs where id = p_run_id and user_id = p_user_id
  ) then
    raise exception 'run_not_owned' using errcode = '42501';
  end if;

  insert into public.agent_team_board (run_id, user_id, kind, slot_key, member_id, summary, payload)
  values (p_run_id, p_user_id, p_kind, p_slot_key, p_member_id, left(coalesce(p_summary, ''), 400), coalesce(p_payload, '{}'::jsonb))
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'created_at', v_row.created_at);
end;
$$;

-- The authoritative spend gate. The in-process TeamBudget mirrors it; this
-- function is what holds when two workers spend at the same instant.
create or replace function public.record_agent_team_spend(
  p_run_id uuid,
  p_user_id uuid,
  p_calls integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls integer := greatest(1, least(coalesce(p_calls, 1), 20));
  v_run public.agent_team_runs%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  update public.agent_team_runs
     set spent_calls = spent_calls + v_calls
   where id = p_run_id
     and user_id = p_user_id
     and status = 'running'
     and spent_calls + v_calls <= budget_calls
  returning * into v_run;

  if v_run.id is null then
    select * into v_run from public.agent_team_runs where id = p_run_id and user_id = p_user_id;
    return jsonb_build_object(
      'ok', false,
      'reason', 'team_exhausted',
      'spent', coalesce(v_run.spent_calls, 0),
      'budget', coalesce(v_run.budget_calls, 0)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'spent', v_run.spent_calls,
    'budget', v_run.budget_calls,
    'remaining', v_run.budget_calls - v_run.spent_calls
  );
end;
$$;

create or replace function public.finish_agent_team_run(
  p_run_id uuid,
  p_user_id uuid,
  p_status text,
  p_result jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.agent_team_runs%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('completed', 'partial', 'failed', 'cancelled') then
    raise exception 'invalid run status' using errcode = '22023';
  end if;

  update public.agent_team_runs
     set status = p_status, result = p_result, completed_at = now()
   where id = p_run_id and user_id = p_user_id
  returning * into v_run;

  if v_run.id is null then
    raise exception 'run_not_owned' using errcode = '42501';
  end if;

  update public.agent_team_claims
     set status = 'released', closed_at = now()
   where run_id = p_run_id and status = 'active';

  insert into public.agent_team_board (run_id, user_id, kind, summary)
  values (p_run_id, p_user_id, 'run', 'run ' || p_status);

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

-- 10. Activity feed --------------------------------------------------------
-- What the app renders instead of a wall of messages: one line per event.

create or replace function public.agent_team_run_activity(
  p_run_id uuid,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid;
  v_run public.agent_team_runs%rowtype;
  v_rows jsonb;
begin
  -- An authenticated caller reads only their own runs. Only the service role
  -- may name a user explicitly, and only for a run it already owns.
  if coalesce(auth.role(), '') = 'service_role' then
    v_user := coalesce(p_user_id, auth.uid());
  else
    v_user := auth.uid();
  end if;
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_run from public.agent_team_runs
   where id = p_run_id and user_id = v_user;
  if not found then
    raise exception 'run_not_owned' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(b) order by b.id), '[]'::jsonb) into v_rows
    from (
      select board.id, board.kind, board.slot_key, board.member_id, board.summary,
             board.payload, board.created_at
        from public.agent_team_board board
       where board.run_id = p_run_id
    ) as b;

  return jsonb_build_object(
    'run', jsonb_build_object(
      'id', v_run.id,
      'status', v_run.status,
      'budget_calls', v_run.budget_calls,
      'spent_calls', v_run.spent_calls,
      'result', v_run.result
    ),
    'rows', v_rows
  );
end;
$$;

revoke all on function public.open_agent_team_run(uuid, uuid, uuid, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.claim_agent_team_slot(uuid, uuid, uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.close_agent_team_claim(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.post_agent_team_board(uuid, uuid, text, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.record_agent_team_spend(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.finish_agent_team_run(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.agent_team_run_activity(uuid, uuid) from public, anon;

grant execute on function public.open_agent_team_run(uuid, uuid, uuid, text, integer, uuid) to service_role;
grant execute on function public.claim_agent_team_slot(uuid, uuid, uuid, text, uuid, integer) to service_role;
grant execute on function public.close_agent_team_claim(uuid, uuid, text) to service_role;
grant execute on function public.post_agent_team_board(uuid, uuid, text, text, uuid, text, jsonb) to service_role;
grant execute on function public.record_agent_team_spend(uuid, uuid, integer) to service_role;
grant execute on function public.finish_agent_team_run(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.agent_team_run_activity(uuid, uuid) to authenticated;

commit;
