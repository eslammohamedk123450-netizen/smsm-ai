-- The manager's conversation on the order, in the day book.
--
-- The thread already lives on the task, but the page reads the day book, and a
-- question the manager asked inside an order has to be visible in the order row
-- he is looking at - not only in a second response the page has to match by id.
--
-- One nullable column, additive and safe to run twice: no row is written and an
-- order that never had a conversation keeps a null thread.

begin;

alter table public.company_orders
  add column if not exists thread jsonb;

commit;
