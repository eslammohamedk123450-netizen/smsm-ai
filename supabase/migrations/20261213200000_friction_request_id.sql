-- A client-side failure has no server turn to be joined to.
--
-- The rule is that every showing of the one sentence writes a cause row naming the request, the step,
-- the model, the reason and the first part of what came back. Four endings are decided by the app
-- alone - a connection that never opens, a stream that goes quiet, a stream that closes with no
-- closing event, and a non-ok response with no code - and those wrote only to suly_friction_events,
-- which had no request id at all. A timeout could be attributed to a conversation and not to a turn.
--
-- Nullable on purpose: older rows have no id, and an event that is not about a turn (a screen open, a
-- support ticket) never will.
alter table public.suly_friction_events
  add column if not exists request_id text;

comment on column public.suly_friction_events.request_id is
  'The turn this event belongs to, when it belongs to one. Matches suly_turn_failures.request_id, so a failure the client decided alone can be read beside the server rows for the same turn.';

create index if not exists suly_friction_events_request_idx
  on public.suly_friction_events (request_id, created_at desc)
  where request_id is not null;

-- The ledger row, so the migration is recorded as applied the way every other one is.
insert into supabase_migrations.schema_migrations (version, name)
values ('20261213200000', 'friction_request_id')
on conflict (version) do nothing;
