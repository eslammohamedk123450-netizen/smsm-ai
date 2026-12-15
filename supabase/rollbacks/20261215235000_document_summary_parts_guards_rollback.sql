-- Rollback for 20261215235000_document_summary_parts_guards.sql
--
-- Drops the release call and the two coherence constraints. A job released by the release call is
-- already back in the queue as an ordinary queued job, so nothing has to be repaired: the queue does
-- not depend on the function existing to run what it already holds.

begin;

drop function if exists public.release_agent_task_job(uuid, text, integer);

alter table public.document_summary_parts
  drop constraint if exists document_summary_parts_running_has_lease,
  drop constraint if exists document_summary_parts_done_has_summary;

commit;
