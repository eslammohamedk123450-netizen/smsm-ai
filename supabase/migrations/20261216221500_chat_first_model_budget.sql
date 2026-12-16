-- The chat order decides who answers, so the first model in that order gets its own time allowance.
--
-- Until now the first horse spent `free_race_timeout_ms`: one row shared by every stage of the turn
-- (planner, reviewer, summarizer, chat), set to 20000 live. The first chat model's slowest
-- successful turn in its last twenty was 19736 ms, which left 264 ms of margin - a guard raised to
-- sit exactly at the edge of what it bounds. A first model cut there hands the turn to the second
-- model in the order, and that changes who wrote the answer for a reason nobody chose.
--
-- 30000 is that 19736 ms plus half again, and it is a number from rows rather than an estimate. It
-- lives here, not in the function: raising or lowering it is an update, not a deploy.
alter table public.ai_router_settings
  add column if not exists chat_first_model_budget_ms integer not null default 30000
    check (chat_first_model_budget_ms between 1000 and 90000);

comment on column public.ai_router_settings.chat_first_model_budget_ms is
  'How long the first model in the chat order may take to start answering before the next model is tried. Default 30000 = the first chat model''s slowest successful turn in its last 20 (19736 ms) plus half again. Read by the chat chain in ai-router; the provider and model timeouts can only shorten it.';

-- Verify after applying:
--   select chat_first_model_budget_ms from public.ai_router_settings where id = 1;  -- 30000
