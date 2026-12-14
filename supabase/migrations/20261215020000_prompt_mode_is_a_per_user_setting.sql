-- The prompt path is a setting on the account, not a field a caller has to pass.
--
-- ai-router already runs a second, shorter prompt when the request carries prompt_mode: "pruned"
-- (read once per turn in ai-router/index.ts). Nothing ever set it, so it was reachable only by
-- posting to the function by hand: not a rollout, and not a test anyone can repeat.
--
-- The setting lives on the account's own row. One nullable column, no default, so every existing
-- account reads as null and takes exactly the path it takes today. telegram-webhook reads it per
-- turn and only the exact value "pruned" selects the second path; a missing row, a missing value or
-- a failed read all fall back to the current path. A prompt experiment must never be the reason a
-- turn breaks.
--
-- Turning it on for one account is one UPDATE on that account's row. This migration switches on no
-- account: it only makes the column exist.
alter table public.suly_profiles
  add column if not exists prompt_mode text;

comment on column public.suly_profiles.prompt_mode is
  'Which prompt path ai-router runs for this account. null = the current path; "pruned" = the short prompt. Read per turn by telegram-webhook, which falls back to the current path on any read failure.';

alter table public.suly_profiles
  drop constraint if exists suly_profiles_prompt_mode_check;
alter table public.suly_profiles
  add constraint suly_profiles_prompt_mode_check
  check (prompt_mode is null or prompt_mode in ('pruned'));
