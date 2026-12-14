-- A cause row now says whether the turn was a test.
--
-- On 14 Dec two rows named `unrun_action_claim` were read as "she promised him something and it
-- never ran". Neither was his: one request had no conversation at all, and the other belonged to a
-- conversation flagged `is_test`, so what the row recorded was a guard catching a probe. The row
-- could not say that. It carried a request id and a conversation id, and a reader had to join two
-- more tables and know that `is_test` exists to learn the turn was not a person.
--
-- The name is also wrong: the row records a promise that was stopped, not a promise that was kept
-- and broken. `action_claim_blocked` says what happened.
alter table public.suly_turn_failures
  add column if not exists is_test boolean not null default false;

comment on column public.suly_turn_failures.is_test is
  'True when the turn belonged to a conversation flagged is_test. A test turn is never a person''s turn: a reader who sees is_test must not read the row as harm done to the account owner.';

comment on column public.suly_turn_failures.reason is
  'Why the turn ended without its draft. `action_claim_blocked` means the reply was stopped before it left, not that a promise was broken.';

-- The two rows written under the old name. A label correction, not a data change: nothing else on
-- the row moves.
update public.suly_turn_failures
   set reason = 'action_claim_blocked'
 where reason = 'unrun_action_claim';

-- The one of the two that reached a chat at all reached a conversation flagged is_test. The other
-- has a null conversation id, so it never became a message anywhere and no flag can be read for it;
-- it stays false rather than being guessed true.
update public.suly_turn_failures f
   set is_test = true
  from public.suly_conversations c
 where c.id = f.conversation_id
   and c.is_test
   and f.is_test = false;
