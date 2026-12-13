-- The rollback for the companies migration.
--
-- Tasks first: company_tasks.company_id references companies(id), so the child
-- table has to go before the parent or the drop is refused.
begin;
drop table if exists public.company_tasks;
drop table if exists public.companies;
commit;
