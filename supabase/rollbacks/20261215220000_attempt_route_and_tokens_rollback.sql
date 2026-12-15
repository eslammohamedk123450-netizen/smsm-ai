-- Rollback for 20261215220000_attempt_route_and_tokens. Drops the three columns; no row is rewritten.

alter table public.ai_model_attempt_logs
  drop column if exists route,
  drop column if exists prompt_tokens,
  drop column if exists completion_tokens;
