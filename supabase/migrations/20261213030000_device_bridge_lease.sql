-- ============================================================
-- One column the first device migration missed: the lease deadline on a job.
--
-- 20261213020000_device_bridge.sql gave a job `leased_at`, which says when a machine took
-- it, but nothing says when to stop believing the machine is still working on it. The
-- protocol reads that deadline when it reports a job, so a machine that died mid-command is
-- closed as expired instead of reading `running` forever.
--
-- Adding it as its own file rather than editing the applied migration: the first one has
-- already run on the project, and a migration that changes after it ran is not a migration.
-- ============================================================

begin;

alter table public.device_bridge_jobs
  add column if not exists lease_expires_at timestamptz;

comment on column public.device_bridge_jobs.lease_expires_at is
  'When the machine''s claim on this job stops being believable. Read when a job is reported; past it the job closes as expired.';

commit;

-- Rollback
--   alter table public.device_bridge_jobs drop column if exists lease_expires_at;
