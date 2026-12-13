-- A conversation that does not spend the person's daily allowance.
--
-- The twenty-turn harness posts as him, so on 13 Dec two rounds plus his own messages exhausted the
-- day: turns 5 to 20 of round three came back «daily_quota_exceeded». The flag lives on the
-- conversation row rather than on the request, so no header or parameter can exempt an ordinary
-- message: the row has to exist and carry it, and the harness prints the conversation id it spent.
alter table public.suly_conversations
  add column if not exists is_test boolean not null default false;
