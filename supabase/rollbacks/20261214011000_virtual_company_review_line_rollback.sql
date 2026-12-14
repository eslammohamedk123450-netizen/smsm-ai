-- Undo 20261214011000_virtual_company_review_line.sql.
--
-- The two columns hold the reviewer's line for approved orders. Dropping them discards those lines,
-- so export first if any order or assignment carries one:
--   select id, day, review_line from public.company_orders where review_line is not null;
--   select id, order_id, review_line from public.company_assignments where review_line is not null;

alter table public.company_orders drop column if exists review_line;
alter table public.company_assignments drop column if exists review_line;
