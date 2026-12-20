-- The ledger has to answer "which bytes are live", not only "which commit was deployed".
--
-- Measured 20 Dec: the marker that told v607 from v606 was in the source of both, and the served
-- artifact hash was the only thing that told them apart. Until now that hash lived in a report, so
-- the question "what is on live" could only be answered by asking an agent instead of reading the
-- ledger. Nullable and not backfilled: the rows before this column existed were never measured for
-- it, and a value nobody read is a value we would be inventing.
alter table public.deploy_log add column if not exists ezbr_sha256 text;
