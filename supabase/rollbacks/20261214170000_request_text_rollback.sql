-- Rollback for 20261214170000_request_text.sql.
alter table public.suly_ai_requests drop column if exists request_text;
