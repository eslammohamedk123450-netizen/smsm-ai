-- Rollback for 20261215236000_document_summaries.sql
--
-- Drops the stored merged summaries. Nothing else reads them: the parts table and the parts it holds
-- are untouched, so a book can be merged again from its parts at any time.

begin;

drop table if exists public.document_summaries;

commit;
