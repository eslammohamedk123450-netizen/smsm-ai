-- Rollback for 20261215020000_prompt_mode_is_a_per_user_setting.
--
-- Drops the setting. The webhook reads a missing column as a failed read and takes the current
-- path, so dropping it while the deployed webhook still asks for it is safe: it changes no answer,
-- it only stops the second prompt path being selectable until the column is back.
alter table public.suly_profiles
  drop constraint if exists suly_profiles_prompt_mode_check;
alter table public.suly_profiles
  drop column if exists prompt_mode;
