-- Rollback for 20261215220000_agent_job_claim.sql
--
-- Drops the claim table and the two functions. A claim row is only a record of which worker took a
-- job, so nothing else has to be repaired: the queue's own lease is untouched by this migration.

drop function if exists public.suly_release_agent_job_claim(uuid, text);
drop function if exists public.suly_claim_agent_job(uuid, text, text, uuid);
drop table if exists public.agent_job_claims;
