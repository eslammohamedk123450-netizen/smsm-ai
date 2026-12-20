-- Regression: a column that exists to measure something has a writer, or it is not there.
--
-- This freezes the column list of the two tables that taught the lesson. Adding a column to either
-- fails the test until the expected list below is updated in the same commit - and updating the list
-- is the moment someone has to answer "who writes this column, and who reads it?".
--
-- What it cannot do: prove a writer exists. A tree-wide version has to scan the application code as
-- well as the database, and that is not something SQL can see. This one forces the question at the
-- two tables where the question was answered wrong on 19 Dec.
--
-- company_reports.telegram_message_id is listed on purpose. It has a writer (agent-task-scheduler
-- sets it to Telegram's own id when a push was accepted) and its nulls mean two different things
-- that telegram_delivered tells apart. That is the opposite of the column the migration dropped, and
-- this list is where the difference is recorded.

begin;

do $test$
declare
  problems text;
begin
  with expected(table_name, column_name) as (
    values
      ('telegram_deliveries', 'delivery_key'),
      ('telegram_deliveries', 'delivery_id'),
      ('telegram_deliveries', 'job_id'),
      ('telegram_deliveries', 'chat_id'),
      ('telegram_deliveries', 'user_id'),
      ('telegram_deliveries', 'conversation_id'),
      ('telegram_deliveries', 'text_sha256'),
      ('telegram_deliveries', 'claimed_at'),
      ('company_reports', 'id'),
      ('company_reports', 'company_id'),
      ('company_reports', 'user_id'),
      ('company_reports', 'day'),
      ('company_reports', 'claimed_at'),
      ('company_reports', 'app_delivered'),
      ('company_reports', 'telegram_delivered'),
      ('company_reports', 'app_reason'),
      ('company_reports', 'telegram_reason'),
      ('company_reports', 'sent_at'),
      ('company_reports', 'telegram_message_id')
  ),
  actual as (
    select table_name, column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name in ('telegram_deliveries', 'company_reports')
  ),
  findings as (
    select 'unexpected_column: ' || a.table_name || '.' || a.column_name as finding
    from actual a
    left join expected e on e.table_name = a.table_name and e.column_name = a.column_name
    where e.column_name is null
    union all
    select 'missing_column: ' || e.table_name || '.' || e.column_name
    from expected e
    left join actual a on a.table_name = e.table_name and a.column_name = e.column_name
    where a.column_name is null
  )
  select string_agg(finding, '; ') into problems from findings;

  if problems is not null then
    raise exception 'measured_columns_regression: % - a column appeared without a writer being declared, or one disappeared. Update the expected list in the same commit and say who writes it.', problems;
  end if;
end;
$test$;

rollback;
