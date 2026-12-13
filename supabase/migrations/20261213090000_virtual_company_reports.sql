-- The 8pm report: one claim per company per day, so a second tick cannot send
-- the same day twice, plus the reviewer's finding codes on the desk row so the
-- report can tell "he said what to fix" from "he only refused".
--
-- Additive and safe to run twice: the table create is guarded, the column add
-- is guarded, the policy is dropped before it is created, and no row is written
-- by the migration itself.

begin;

create table if not exists public.company_reports (
  id uuid primary key default gen_random_uuid(),
  -- The company row, so the unique claim below rides on the same key the
  -- company itself uses: deleting a company deletes its claims with it, and the
  -- cascade cannot leave a report for a company that no longer exists.
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  claimed_at timestamptz not null default now(),
  app_delivered boolean not null default false,
  telegram_delivered boolean not null default false,
  app_reason text,
  telegram_reason text,
  sent_at timestamptz,
  -- The claim: the first writer for a company's day wins, everyone after it
  -- sees the row and sends nothing.
  constraint company_reports_company_day_unique unique (company_id, day)
);

create index if not exists company_reports_day_idx
  on public.company_reports (company_id, day desc);

-- Which findings the reviewer raised, not just the sentence. An empty array
-- means the reviewer refused without naming anything, and the report says so.
alter table public.company_assignments
  add column if not exists review_codes text[] not null default '{}';

alter table public.company_reports enable row level security;

drop policy if exists company_reports_owner_select on public.company_reports;
create policy company_reports_owner_select
  on public.company_reports for select to authenticated
  using (user_id = (select auth.uid()));

commit;
