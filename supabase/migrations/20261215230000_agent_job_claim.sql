-- One generation per job, claimed before the work starts.
--
-- The queue hands a job to a second worker when the first worker's lease expires, and the second
-- worker used to run the whole turn again: two model calls, two answers, one person. The delivery
-- claim in telegram_deliveries stops the second copy of a message that was already sent; it cannot
-- stop the second generation, because the generation happens before anything is delivered.
--
-- The claim is the job id. The first worker to insert wins and runs; every later worker reads the
-- row and does nothing. A worker gives the claim back only when it knows it produced nothing, so a
-- transient failure still gets its retry. The row also says which job type it was, so a claim left
-- behind by a job type that no longer exists is visible rather than mysterious.
--
-- Rollback: supabase/rollbacks/20261215230000_agent_job_claim_rollback.sql

create table if not exists public.agent_job_claims (
  job_id uuid primary key,
  user_id uuid,
  kind text not null,
  claimed_by text not null,
  claimed_at timestamptz not null default now()
);

alter table public.agent_job_claims enable row level security;
revoke all on table public.agent_job_claims from public, anon, authenticated;
grant all on table public.agent_job_claims to service_role;

comment on table public.agent_job_claims is
  'One row per job that has been taken for generation. The job id is the key, so a reclaimed job cannot generate twice.';

-- The claim itself. `on conflict do nothing` is the whole mechanism: the insert either lands (this
-- caller runs) or it does not (someone else already has it, and the row says who).
create or replace function public.suly_claim_agent_job(
  p_job_id uuid,
  p_kind text,
  p_claimed_by text,
  p_user_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_claimed_at timestamptz;
  v_row public.agent_job_claims;
begin
  if p_job_id is null then
    return jsonb_build_object('claimed', false, 'claimed_by', null, 'claimed_at', null);
  end if;

  insert into public.agent_job_claims (job_id, user_id, kind, claimed_by)
  values (
    p_job_id,
    p_user_id,
    coalesce(nullif(btrim(p_kind), ''), 'unknown'),
    coalesce(nullif(btrim(p_claimed_by), ''), 'unknown')
  )
  on conflict (job_id) do nothing
  returning claimed_at into v_claimed_at;

  if v_claimed_at is not null then
    return jsonb_build_object('claimed', true, 'claimed_by', null, 'claimed_at', v_claimed_at);
  end if;

  select * into v_row from public.agent_job_claims where job_id = p_job_id;
  return jsonb_build_object(
    'claimed', false,
    'claimed_by', v_row.claimed_by,
    'claimed_at', v_row.claimed_at
  );
end;
$fn$;

-- Giving it back. Only the worker that took it may hand it back, so a worker that lost its lease
-- cannot release a claim that a newer worker now holds.
create or replace function public.suly_release_agent_job_claim(
  p_job_id uuid,
  p_claimed_by text
) returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_deleted integer;
begin
  delete from public.agent_job_claims
  where job_id = p_job_id
    and claimed_by = coalesce(nullif(btrim(p_claimed_by), ''), 'unknown');
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$fn$;

revoke all on function public.suly_claim_agent_job(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.suly_release_agent_job_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.suly_claim_agent_job(uuid, text, text, uuid) to service_role;
grant execute on function public.suly_release_agent_job_claim(uuid, text) to service_role;
