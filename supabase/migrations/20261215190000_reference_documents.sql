-- The documents she keeps, so a question about a file reaches the part that answers it.
--
-- The intake used to cut a document at 6,000 characters, paste that into the turn, and forget the
-- rest: the end of a file never reached her. These two tables are where the file goes instead - one
-- row per document, one row per part, split on the file's own page breaks.
--
-- Both tables are closed to clients: RLS on with no policy denies every role except the table owner
-- and a service role with BYPASSRLS, which is exactly who reads them (the edge functions). The
-- ownership check lives in the code path that reads them, and it is a filter on user_id on the parent
-- row - the parts table has no user column, so it is reached only through a document this account owns.
--
-- Rollback: supabase/rollbacks/20261215190000_reference_documents_rollback.sql

begin;

create table if not exists public.reference_documents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  mime        text,
  chars       integer not null default 0,
  parts       integer not null default 0,
  source      text,
  message_id  text,
  created_at  timestamptz not null default now()
);

create index if not exists reference_documents_owner_created
  on public.reference_documents (user_id, created_at desc);

create table if not exists public.reference_document_parts (
  document_id uuid not null references public.reference_documents (id) on delete cascade,
  position    integer not null,
  label       text not null,
  body        text not null,
  primary key (document_id, position)
);

alter table public.reference_documents       enable row level security;
alter table public.reference_document_parts  enable row level security;

-- The two properties this migration claims, asserted at the moment it is applied: a document cannot
-- outlive its account, and its parts cannot outlive the document. A cascade that is not there is a
-- table of orphans nobody notices until a deletion leaves them behind.
do $verify$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ')
    into v_missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in ('reference_documents', 'reference_document_parts')
    and c.relrowsecurity is false;
  if v_missing is not null then
    raise exception 'reference documents: RLS is off on %', v_missing;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'reference_document_parts_document_id_fkey'
      and confdeltype = 'c'
  ) then
    raise exception 'reference documents: parts are not deleted with their document';
  end if;
end
$verify$;

commit;
