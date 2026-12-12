-- The virtual company: one roster per person, and the tasks it worked.
-- A company is a configuration over the existing agent runtime, so these tables
-- hold no prompt, no credential and no billing state: the roster, the task that
-- was sent, what each department was asked, and the reviewer's verdict.

begin;

create table if not exists public.company_rosters (
  user_id uuid primary key references auth.users(id) on delete cascade,
  company jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.company_tasks (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id text not null,
  objective text not null check (char_length(trim(objective)) between 1 and 2000),
  status text not null check (status in ('done','held','triage','failed')),
  route jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists company_tasks_owner_created_idx
  on public.company_tasks (user_id, created_at desc);

alter table public.company_rosters enable row level security;
alter table public.company_tasks enable row level security;

-- The page reads its own company and tasks. Writes go through the company
-- function with the service role, which is the only writer of these rows.
drop policy if exists company_rosters_owner_select on public.company_rosters;
create policy company_rosters_owner_select
  on public.company_rosters for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists company_tasks_owner_select on public.company_tasks;
create policy company_tasks_owner_select
  on public.company_tasks for select to authenticated
  using (user_id = (select auth.uid()));

commit;
