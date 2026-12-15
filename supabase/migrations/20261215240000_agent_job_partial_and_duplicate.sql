-- A row has to say what actually happened: delivered-and-not-finished is not a failure, and a
-- second job on a turn that already delivered did not deliver.
--
-- On 15 Dec two summaries were delivered for one ask, and both rows said `failed / part_failed`
-- with completed_at one second AFTER the message reached him. The ledger and his chat disagreed,
-- which makes every monitor and every later decision wrong.
--
-- 1. `partial`  - delivered, and the document was not covered to the end. Coverage goes in
--                 result.coverage = {covered_through, total_pages, delivered_message_id}.
-- 2. `duplicate`- a job that lost the delivery claim for its turn. It records the job that won.
-- 3. `turn_key` - the turn a job delivers for (conversation:user_message_id). The delivery claim is
--                 taken on the turn, not on the job, so two jobs cannot both own one reply.
alter table public.agent_task_jobs drop constraint if exists agent_task_jobs_status_check;
alter table public.agent_task_jobs add constraint agent_task_jobs_status_check
  check (status = any (array['queued','running','completed','failed','cancelled','partial','duplicate']));

alter table public.agent_task_jobs add column if not exists turn_key text;
create index if not exists agent_task_jobs_turn_key_idx
  on public.agent_task_jobs (turn_key) where turn_key is not null;

-- First claim wins, and the winner is the job id that owns the reply. A second job for the same turn
-- gets null and finishes `duplicate` with the winner's id, so a later reader can follow the turn to
-- the message he actually received.
create or replace function public.suly_claim_turn_delivery(p_turn_key text, p_job_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_owner uuid;
begin
  if coalesce(btrim(p_turn_key), '') = '' or p_job_id is null then
    return null;
  end if;
  -- Serialise claims for one turn only; different turns never wait on each other.
  perform pg_advisory_xact_lock(hashtextextended('turn_delivery:' || p_turn_key, 0));
  select id into v_owner
    from public.agent_task_jobs
   where turn_key = p_turn_key
     and status in ('completed', 'partial')
     and completed_at is not null
   order by completed_at asc
   limit 1;
  if v_owner is not null then
    return v_owner;
  end if;
  update public.agent_task_jobs
     set turn_key = p_turn_key,
         payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object('delivering_job_id', p_job_id::text),
         updated_at = now()
   where id = p_job_id
     and (turn_key is null or turn_key = p_turn_key);
  if not found then
    return null;
  end if;
  return p_job_id;
end;
$function$;
