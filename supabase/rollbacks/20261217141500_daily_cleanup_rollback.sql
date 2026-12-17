-- Rollback for 20261217141500_daily_cleanup.sql
--
-- Removes the job first, then the function, then the two tables. The run log goes with the table:
-- a rollback means the cleanup never happened, and the counts it recorded are part of it.

do $do$
begin
  if exists (select 1 from cron.job where jobname = 'suly-cleanup-daily') then
    perform cron.unschedule('suly-cleanup-daily');
  end if;
end;
$do$;

drop function if exists public.suly_cleanup_daily(text);
drop table if exists public.suly_cleanup_runs;
drop table if exists public.suly_cleanup_settings;
