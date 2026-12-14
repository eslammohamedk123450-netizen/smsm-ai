-- A record table needs a key, but not one that deletes history.
--
-- public.migration_sources already has a primary key on (version, file), which is why one version can
-- appear several times: 18 versions hold more than one row, up to four for 20261213020000. A version
-- that ran twice with different bytes is a real event - a file was corrected and re-run - and both
-- facts belong in the record. Tidying them away would leave a record tidier than what happened.
--
-- So the key is the pair. One version can only appear once per set of bytes, which is what makes the
-- hash evidence: two rows for the same version now always mean two different files ran.
--
-- Which row is current, since this index deliberately does not say: the newest by recorded_at. That is
-- also what the runner writes - it replaces the row for a version when a corrected file is applied -
-- so the newest row is the one that describes the bytes in the tree today. A reader who wants "the
-- current file for version X" writes a query or a view for it; nothing is deleted to make that true.
create unique index if not exists migration_sources_version_sha_idx
  on public.migration_sources (version, sha256);

comment on index public.migration_sources_version_sha_idx is
  'One row per (version, sha256): the same version may appear more than once only when different bytes ran. The newest row by recorded_at is the current file for that version.';
