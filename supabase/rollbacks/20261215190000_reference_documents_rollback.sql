-- Undo 20261215190000_reference_documents.sql. The tables hold only documents stored since this
-- migration, and nothing else references them, so dropping them loses nothing that a person can
-- still ask for: the file itself is still in his chat.
begin;

drop table if exists public.reference_document_parts;
drop table if exists public.reference_documents;

commit;
