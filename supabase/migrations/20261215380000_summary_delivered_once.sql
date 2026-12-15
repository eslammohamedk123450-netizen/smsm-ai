-- A document's summary is delivered once, and its row says so.
--
-- Measured at 00:19 on 16 Dec: the same 2,536 characters reached him three times (20:58:38,
-- 21:19:04, 21:57:06) from one stored summary. The claim in summary_delivery was keyed on the turn,
-- so every new turn that touched the document was a fresh claim and a fresh delivery. The work was
-- done; the record of it having been delivered is what was missing.
--
-- Null means not delivered yet, never "unknown": the row is created by the summariser before any
-- delivery is attempted.

alter table public.document_summaries
  add column if not exists delivered_at timestamp with time zone;

comment on column public.document_summaries.delivered_at is
  'When this document''s summary was handed to the person. Null means it has not been. A later turn reads this and answers with a pointer instead of sending the text again.';
