-- This file is the ROLLBACK for 20261220183000_deploy_log_records_the_served_bytes: it removes the
-- column the migration added.
--
-- What it costs, said out loud: every ezbr_sha256 written after the migration is dropped with the
-- column, and it cannot be recovered from the ledger. The value is still readable per deploy from the
-- functions API, which is where it was read from in the first place, so a rollback returns the ledger
-- to the state it was in - it does not lose the fact, only the record of it.

alter table public.deploy_log
  drop column if exists ezbr_sha256;
