-- The reviewer's line on an approved order.
--
-- `review_note` holds a refusal by design, so an approval had nowhere to live: on 14 Dec an order
-- ليلى approved showed no verdict on the desk sheet or the order card, and read as a hole. This is
-- the same line for the other verdict, kept apart from the refusal note on purpose.

alter table public.company_orders
  add column if not exists review_line text;

alter table public.company_assignments
  add column if not exists review_line text;
