-- The card's arguments, written down beside the turn they were shown on.
--
-- A confirmed write arrives as a new turn with the model's fresh composition. Until now nothing on
-- the skill path compared that composition with what the card showed, so calendar and the GitHub
-- writes could run fields the person never approved. The connector path compared its payload and
-- refused; this column is what lets the skill path do the same, server-side, without trusting the
-- client's own rendering of the preview.
--
-- Shape: {"tool": "calendar.create_event", "preview": {...the exact input the card displayed...}}
-- Written when a turn returns needs_confirmation, read on the confirmed turn that echoes that
-- request id, and left in place afterwards as the record of what was approved.

alter table public.suly_ai_requests
  add column if not exists approved_write_preview jsonb;

comment on column public.suly_ai_requests.approved_write_preview is
  'The tool and arguments the approval card showed, written when the turn stopped for confirmation. A confirmed write whose arguments differ from these is refused, not executed.';
