-- A row that was measured and a row that was written from memory look the same in this table.
--
-- Measured 21 Dec: v664 was serving at 12:19:42 and the ledger had no row for it; the rows written
-- afterwards (880-883) were reconstructed from the lane's own log after the fact, and nothing in the
-- row said so. The ledger is the record people argue from, so the difference has to live in the row:
-- a measurement carries the sha it read and the counters it ran, a reconstruction carries a claim.
--
-- The default is 'backfilled' on purpose. A writer that knows nothing about this column cannot claim
-- a measurement by accident; only a row someone actually measured is moved to 'measured', and the
-- note beside it carries the sha and the test counts that were read.
alter table public.deploy_log
  add column if not exists provenance text not null default 'backfilled';

alter table public.deploy_log
  drop constraint if exists deploy_log_provenance_check;

alter table public.deploy_log
  add constraint deploy_log_provenance_check check (provenance in ('measured', 'backfilled'));
