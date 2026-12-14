-- Undo the order thread column. The conversations themselves live on the task,
-- so dropping this column loses no order and no work.

begin;

alter table public.company_orders
  drop column if exists thread;

commit;
