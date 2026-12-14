-- Rollback for 20261214160000_turn_failure_test_mark.sql.
-- The reason labels go back to the name the code used before this change, and the column is dropped.
update public.suly_turn_failures
   set reason = 'unrun_action_claim'
 where reason = 'action_claim_blocked';

alter table public.suly_turn_failures drop column if exists is_test;
