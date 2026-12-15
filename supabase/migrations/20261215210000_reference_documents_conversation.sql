-- A document belongs to the conversation it arrived in, and to the file it came from.
--
-- The offer she makes on the file turn is kept by the conversation, so a later turn that accepts it
-- can find the document without reading anything out of the message text: the row carries the
-- conversation, and the Telegram file id carries the file itself, so the summary job can read the
-- pages the turn could not.
--
-- Rollback: supabase/rollbacks/20261215210000_reference_documents_conversation_rollback.sql

alter table public.reference_documents
  add column if not exists conversation_id uuid,
  add column if not exists telegram_file_id text;

create index if not exists reference_documents_conversation_created
  on public.reference_documents (user_id, conversation_id, created_at desc);
