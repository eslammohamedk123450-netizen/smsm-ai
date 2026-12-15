drop index if exists public.reference_documents_conversation_created;

alter table public.reference_documents
  drop column if exists conversation_id,
  drop column if exists telegram_file_id;
