-- Undo 20261219120000_vault_read_watch.sql.
--
-- Removes the hourly watch, the two tables and the rule function. After this the project has no
-- record of who reads the vault and how much, which is the state it was in before - not a safer one.

begin;

do $job$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'suly-vault-read-watch' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
end;
$job$;

drop function if exists public.suly_vault_read_watch();
drop function if exists public.suly_vault_read_rule(text, bigint, bigint, text);
drop table if exists public.vault_read_alerts;
drop table if exists public.vault_read_state;

commit;
