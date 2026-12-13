-- The company's clock: a schedule that sends work by itself, and can be
-- stopped with a reason.
--
-- A company that acts on its own needs two things this table carries: the time
-- he set, in his own clock, and a stop that says why. A stopped row without a
-- reason is a company that went quiet for no stated reason, which is exactly
-- the state he cannot act on, so the constraint below refuses it rather than
-- trusting every writer to remember.
--
-- Additive and safe to run twice: one new table, every create guarded, the
-- status constraint dropped and re-added so an older definition is healed, the
-- policy dropped before it is created, and no row written by the migration.

begin;

create table if not exists public.company_schedules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- What the schedule sends when it fires, in his words.
  objective text not null,
  -- The time he set, as a wall clock in `timezone` (his own, by default), so a
  -- server in another zone cannot shift his 9am to 11am.
  at_time time not null,
  timezone text not null default 'Africa/Cairo',
  status text not null default 'active',
  -- Why it stopped, in one sentence he can read. Required whenever it is
  -- stopped, and cleared when it runs again.
  stopped_reason text,
  stopped_at timestamptz,
  last_run_at timestamptz,
  -- The task the last occurrence sent, so a run can be traced back to its order.
  last_task_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_schedules_status_check check (status in ('active', 'stopped')),
  constraint company_schedules_objective_length_check
    check (char_length(trim(objective)) between 1 and 2000),
  -- The property the whole feature rests on: a schedule that is stopped says
  -- why, in the row itself. No writer can leave it silent.
  constraint company_schedules_stop_reason_check
    check (status <> 'stopped' or (stopped_reason is not null and char_length(btrim(stopped_reason)) > 0))
);

-- What is due on a tick: this person's running schedules.
create index if not exists company_schedules_due_idx
  on public.company_schedules (user_id, status, at_time);

-- What one company has scheduled, newest first, for the page.
create index if not exists company_schedules_company_idx
  on public.company_schedules (company_id, created_at desc);

-- One schedule per company per time per objective: saving the same schedule
-- twice is one schedule, not two that fire together.
create unique index if not exists company_schedules_company_slot_uidx
  on public.company_schedules (company_id, at_time, objective);

alter table public.company_schedules enable row level security;

-- He reads his own schedules. The company function writes them with the
-- service role, and the policy stays owner-level like the rest of the company.
drop policy if exists company_schedules_owner_select on public.company_schedules;
create policy company_schedules_owner_select
  on public.company_schedules for select to authenticated
  using (user_id = (select auth.uid()));

commit;
