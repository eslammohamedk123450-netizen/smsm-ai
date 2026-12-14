-- Undo the backfill: the orders that carry a price question get their thread
-- cleared again, which is the state they were in before it ran. An order that has
-- been answered since is left alone, because its thread is no longer just the
-- question.

begin;

update public.company_orders
set thread = null
where thread is not null
  and thread->>'awaiting' = 'true'
  and thread->>'cleared' = 'false'
  and thread->'messages'->0->>'text' like '%السعر النهائي كام%';

commit;
