-- The day book: what the manager ordered today, and what each desk did about it.
--
-- Additive only, and safe to run twice: two new tables, every create guarded,
-- the status constraints dropped and re-added so an older definition is healed,
-- and no row written by the migration itself.
--
-- company_id is here from the first row, not added later, so a person with more
-- than one company never has to have their day book re-keyed.

begin;

create table if not exists public.company_orders (
  id text primary key,
  -- The company row, and not a copy of its name: a company that is deleted
  -- takes its day book with it, and one person's two companies never share a
  -- row.
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  objective text not null,
  manager_note text not null,
  status text not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists company_orders_day_idx
  on public.company_orders (company_id, day desc, created_at desc);

create table if not exists public.company_assignments (
  id text primary key,
  order_id text not null references public.company_orders(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  department_key text not null,
  department_name text not null,
  agent_name text not null,
  brief text not null,
  organised text,
  did text not null default '',
  status text not null,
  review_note text,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now()
);

-- One desk, one row per order: a retried send cannot write a second assignment.
create unique index if not exists company_assignments_order_desk_uidx
  on public.company_assignments (order_id, department_key);

create index if not exists company_assignments_day_idx
  on public.company_assignments (company_id, day desc);

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'company_orders_status_check') then
    alter table public.company_orders drop constraint company_orders_status_check;
  end if;
  alter table public.company_orders
    add constraint company_orders_status_check
    check (status in ('working', 'done', 'held', 'triage', 'failed'));

  if exists (select 1 from pg_constraint where conname = 'company_assignments_status_check') then
    alter table public.company_assignments drop constraint company_assignments_status_check;
  end if;
  alter table public.company_assignments
    add constraint company_assignments_status_check
    check (status in ('queued', 'running', 'done', 'held', 'failed'));

  if exists (select 1 from pg_constraint where conname = 'company_assignments_duration_check') then
    alter table public.company_assignments drop constraint company_assignments_duration_check;
  end if;
  alter table public.company_assignments
    add constraint company_assignments_duration_check
    check (duration_ms is null or duration_ms >= 0);
end $$;

alter table public.company_orders enable row level security;
alter table public.company_assignments enable row level security;

-- He reads his own day book. The company function writes it with the service role.
drop policy if exists company_orders_owner_select on public.company_orders;
create policy company_orders_owner_select
  on public.company_orders for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists company_assignments_owner_select on public.company_assignments;
create policy company_assignments_owner_select
  on public.company_assignments for select to authenticated
  using (user_id = (select auth.uid()));

commit;
