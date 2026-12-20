-- Drop a column that measured nothing, and could only be read as evidence of failure.
--
-- public.telegram_deliveries.message_id (uuid, nullable, no default) had zero writers and zero
-- readers. Measured on the live database, 20 Dec 2026:
--   * 4 rows in the table, 0 non-null message_id values, count(distinct message_id) = 0;
--   * 0 dependencies in pg_depend - no index, no constraint, no view, no trigger, no policy;
--   * the only function that touches this table, suly_claim_telegram_delivery, inserts an explicit
--     column list (delivery_key, delivery_id, job_id, chat_id, user_id, conversation_id,
--     text_sha256, claimed_at) and never names message_id;
--   * no deployed edge function writes it either - the two that mention the table
--     (agent-task-worker, agent-task-scheduler) mention it in comments and call that same RPC.
--
-- Unused would be harmless. Misleading is not: a null read from this column looks like evidence that
-- a delivery failed, and on 19 Dec that is exactly how it was read while diagnosing a company report
-- that had in fact been delivered. The field that records delivery is
-- company_reports.telegram_delivered with company_reports.telegram_reason, and the id of an accepted
-- message is company_reports.telegram_message_id, which has a writer.
--
-- The rule this establishes: a column that exists to measure something ships with its writer in the
-- same commit, or it does not ship. supabase/tests/measured_columns_regression.sql holds the line for
-- the two tables that taught it.
--
-- Dropping is safe to run twice, and the rollback in supabase/rollbacks/ restores the shape (there is
-- no data to restore: the column never held a value).

begin;

alter table public.telegram_deliveries
  drop column if exists message_id;

commit;
