-- supabase/migrations/20261218100000_model_input_log_keeps_seven_days.sql
--
-- The input and output of a turn are kept for seven days, then the text goes and the row stays.
--
-- Owner's decision, 18 Dec: the columns ai_model_attempt_logs.request_text and .response_text were
-- already there and nothing wrote them, so a wrong answer could not be traced to its input. Writing
-- them makes every attempt row a piece of a real conversation, and the owner ruled out turning the
-- database into an archive of them. Seven days is the ceiling: long enough to explain a failure, not
-- long enough to become a history nobody asked to keep.
--
-- The row itself survives - status, model, route, cost and error code are the health record and are
-- not personal text. Only the two text columns are cleared, and only when they are older than the
-- window, so a running purge never touches a turn someone is still looking at today.

begin;

create or replace function public.suly_purge_model_input_text(days integer default 7)
returns integer
language plpgsql
security definer
set search_path = 'pg_catalog', 'public'
as $$
declare
  cleared integer;
begin
  if days is null or days < 1 then
    raise exception 'the window must be at least one day';
  end if;
  update public.ai_model_attempt_logs
     set request_text = null,
         response_text = null
   where created_at < now() - make_interval(days => days)
     and (request_text is not null or response_text is not null);
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

comment on function public.suly_purge_model_input_text(integer) is
  'Clears the stored prompt and answer text older than the window. The attempt row stays: it is the health record.';

-- Run it once a day. pg_cron is present on this project (the health probe uses it); if it is not, the
-- function above is still callable by hand and the schedule simply does not exist.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('suly_purge_model_input_text')
      where exists (select 1 from cron.job where jobname = 'suly_purge_model_input_text');
    perform cron.schedule('suly_purge_model_input_text', '17 3 * * *', $cron$select public.suly_purge_model_input_text(7)$cron$);
  end if;
end;
$$;

commit;
