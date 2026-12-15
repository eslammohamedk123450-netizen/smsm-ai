-- The merged summary, kept against the document rather than against the turn that asked for it.
--
-- The turn owns the message: two questions about the same book are two turns and two replies, and the
-- delivery of each is claimed by its turn. The book itself is read once. This table is the other half
-- of that split - the merged summary is a fact about the document, so a second ask reuses it instead
-- of spending the merge again, and a book is never summarised from scratch twice.
--
-- Only a complete summary is ever written here: a book with an unread range is not stored as the
-- book's summary, because the next ask would then be answered with a partial read presented as whole.
--
-- Rollback: supabase/rollbacks/20261215236000_document_summaries_rollback.sql

begin;

create table if not exists public.document_summaries (
  document_id uuid primary key references public.reference_documents (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  summary     text not null,
  parts_total integer not null default 0 check (parts_total >= 0),
  parts_done  integer not null default 0 check (parts_done >= 0),
  unread      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint document_summaries_unread_is_array check (jsonb_typeof(unread) = 'array')
);

create index if not exists document_summaries_owner_idx
  on public.document_summaries (user_id, updated_at desc);

alter table public.document_summaries enable row level security;
revoke all on public.document_summaries from anon, authenticated;
grant all on public.document_summaries to service_role;

do $verify$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'document_summaries' and c.relrowsecurity is true
  ) then
    raise exception 'document summaries: RLS is off';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'document_summaries_document_id_fkey' and confdeltype = 'c'
  ) then
    raise exception 'document summaries: a summary is not deleted with its document';
  end if;
end
$verify$;

comment on table public.document_summaries is
  'The merged summary of a complete document, one row per document, service_role only: the document is read once, the turn is answered as often as it is asked.';

commit;
