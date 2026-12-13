-- Undo 20261213090000_virtual_company_reports.sql. Nothing automatic reads this
-- file: the rollback for a change belongs beside it in supabase/rollbacks/.

begin;

drop table if exists public.company_reports;

alter table public.company_assignments
  drop column if exists review_codes;

commit;
