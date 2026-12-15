-- What a step's result must say in full, in its own column.
--
-- Measured at 23:34: a file.make step came back ok, its excerpt was cut at 200 characters, and the
-- field that mattered — the document id, null because the record had failed — sat past the cut where
-- nobody read it. A row that is ok with a lost pointer past the truncation is a row that lies by
-- omission, and we spent an hour on the consequences of exactly that.
--
-- The excerpt is for prose: a search answer, a tool's sentence. This column is for the fields a tool
-- declares it must be able to state in full — the pointer, the id, whether the record landed — so a
-- structured result never depends on the front of a string.
--
-- jsonb rather than one column per field: the surface grows by decision (direct_loop_surface_test.ts
-- pins it), and a named column per field would mean a migration every time a tool has a new kind of
-- answer. The keys are the tool's own names and the row is read with ->> in one query.
--
-- Null means the tool declared nothing; it does not mean the step produced nothing.

alter table public.suly_direct_steps
  add column if not exists result_fields jsonb;

comment on column public.suly_direct_steps.result_fields is
  'The fields a tool declared must survive in full (reference, ids, whether a record landed). The 200-character excerpt is for prose only.';
