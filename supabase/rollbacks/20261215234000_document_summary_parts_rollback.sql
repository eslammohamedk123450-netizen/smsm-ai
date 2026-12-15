-- Rollback for 20261215234000_document_summary_parts.sql
--
-- Drops the split and its three functions. Nothing else references them: the table is written and
-- read only by the summary job, so dropping it leaves the queue and the documents intact. A summary
-- already delivered in a conversation stays in the conversation - it is an ordinary message row.

begin;

drop function if exists public.finish_document_summary_part(uuid, text, text, text, text);
drop function if exists public.claim_document_summary_parts(uuid, uuid, text, integer, integer, uuid, integer, text);
drop function if exists public.seed_document_summary_parts(uuid, uuid, uuid, integer, integer, text);

drop table if exists public.document_summary_parts;

commit;
