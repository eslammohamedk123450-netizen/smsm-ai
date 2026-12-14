-- A request now records what it was asked.
--
-- On 14 Dec a turn's question could not be recovered from its own record: the request row carried a
-- user_message_id that was null, and the conversation had no user message row, because the caller was
-- the harness and it never writes one. The question had to be inferred from a reviewer's refusal.
--
-- The inbound message is already stored for every channel that writes its own user row. This column
-- covers the rest: the last user turn is written onto the request the moment the claim succeeds, so a
-- completed request can always say what it was asked, and a turn that dies mid-flight leaves its
-- question behind too.
alter table public.suly_ai_requests
  add column if not exists request_text text;

comment on column public.suly_ai_requests.request_text is
  'The last user turn of this request, capped at 4000 characters, written when the claim succeeds. It exists so a request whose caller does not write a user message row can still say what it was asked.';
