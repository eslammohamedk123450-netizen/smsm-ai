-- The rollback for the company schedules migration.
begin;
drop table if exists public.company_schedules;
commit;
