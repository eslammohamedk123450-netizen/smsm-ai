-- The virtual company: a person's companies, and the tasks each one worked.
--
-- Additive only. It creates two new tables and touches nothing that already
-- exists, so it is safe on a live project that already holds his data, and it
-- can be run twice: every statement is guarded, and the status constraint is
-- dropped and re-added so an older definition of it is healed rather than left
-- behind.
--
-- A company is a configuration over the existing agent runtime, so these tables
-- hold no prompt, no credential and no billing state: the roster, the task that
-- was sent, the routing, and the reviewer's verdict.
--
-- One row per company, not one row per person. He asked for more than one
-- company: a primary key of user_id would make the second one a duplicate key
-- instead of a second company, and would leave hires, departments and
-- permissions with nowhere to live for it.

begin;

create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  -- The owner, not the key: a person has as many companies as they make.
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The name the switcher shows, kept out of the roster jsonb so his companies
  -- can be listed and ordered without reading every roster.
  name text not null,
  field text not null,
  -- The whole roster: the officers, the departments, their personas, their
  -- skills and the tool scopes the company is allowed to reach.
  roster jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Two companies for one person, never two with the same name: the switcher
  -- shows names, so a duplicate is a list he cannot tell apart. Creating the
  -- same name twice updates the company he already has instead of adding a
  -- copy of it.
  constraint companies_owner_name_unique unique (user_id, name)
);

-- The switcher's read: his companies, newest first.
create index if not exists companies_owner_updated_idx
  on public.companies (user_id, updated_at desc);

create table if not exists public.company_tasks (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The type moves with the key: a text company_id cannot reference a uuid
  -- company, and a company that is deleted takes its tasks with it rather than
  -- leaving rows that point at nothing.
  company_id uuid not null references public.companies(id) on delete cascade,
  objective text not null,
  status text not null,
  route jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

-- What a company worked, and what one person's companies worked. Two companies
-- under one owner must never read each other's tasks, so the company index is
-- the one the page uses and the owner index is the one the switcher uses.
create index if not exists company_tasks_company_created_idx
  on public.company_tasks (company_id, created_at desc);

create index if not exists company_tasks_owner_created_idx
  on public.company_tasks (user_id, created_at desc);

-- working: the departments are queued or running and the page may be closed.
-- done/held/triage/failed are the terminal states the page renders.
do $$
begin
  if exists (
    select 1 from pg_constraint where conname = 'company_tasks_status_check'
  ) then
    alter table public.company_tasks drop constraint company_tasks_status_check;
  end if;
  alter table public.company_tasks
    add constraint company_tasks_status_check
    check (status in ('working', 'done', 'held', 'triage', 'failed'));

  if exists (
    select 1 from pg_constraint where conname = 'company_tasks_objective_length_check'
  ) then
    alter table public.company_tasks drop constraint company_tasks_objective_length_check;
  end if;
  alter table public.company_tasks
    add constraint company_tasks_objective_length_check
    check (char_length(trim(objective)) between 1 and 2000);
end $$;

alter table public.companies enable row level security;
alter table public.company_tasks enable row level security;

-- The page reads its own companies and their tasks. Writes go through the
-- company function with the service role, which is the only writer of these
-- rows. Both policies stay owner-level: a company id is never enough on its own
-- to read a row, so a leaked id from another person reads nothing.
drop policy if exists companies_owner_select on public.companies;
create policy companies_owner_select
  on public.companies for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists company_tasks_owner_select on public.company_tasks;
create policy company_tasks_owner_select
  on public.company_tasks for select to authenticated
  using (user_id = (select auth.uid()));

commit;
