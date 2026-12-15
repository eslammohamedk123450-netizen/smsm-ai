-- A book is read in parts, by parts, at the same time.
--
-- The first cut walked a book in one chain: one worker, one summary carried forward, every batch
-- waiting for the one before it. That serialises the work - a long book outlives its lease, a run
-- that dies takes the whole book back to page one, and one batch that fails ends the book at the part
-- it reached with an offer to continue. This is the split written down instead: one row per part, and
-- the part - not the book - is the unit of work. Ten workers read ten parts at once, a part that dies
-- is reclaimed on its own, and one merge at the end produces the single message.
--
-- A range is a range in the document's own unit. `page` is a file that opened and can be read page by
-- page; `part` is text that was stored in parts and whose file never opened - the live book that
-- stopped at part 18 of 379 is that second kind, and the same table, claim and merge carry both.
--
-- What the table guarantees, and what the functions enforce:
--   - the ranges are fixed when the split is recorded and never recomputed from a count later;
--   - one owner per part at any instant (`for update skip locked` in the claim);
--   - a part that dies is claimable the moment its own 90-second lease lapses, not when the whole
--     job's lease does;
--   - only the worker holding a part can end it, so a reclaimed part cannot be overwritten by the
--     worker it was taken from.
--
-- Rollback: supabase/rollbacks/20261215234000_document_summary_parts_rollback.sql

begin;

create table if not exists public.document_summary_parts (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.reference_documents (id) on delete cascade,
  job_id       uuid references public.agent_task_jobs (id) on delete set null,
  user_id      uuid not null references auth.users (id) on delete cascade,
  part_index   integer not null check (part_index >= 0),
  unit         text not null default 'page' check (unit in ('page', 'part')),
  from_unit    integer not null check (from_unit >= 1),
  to_unit      integer not null check (to_unit >= from_unit),
  status       text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed')),
  summary      text,
  error_code   text,
  attempts     integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  claimed_by   text,
  claimed_at   timestamptz,
  lease_until  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint document_summary_parts_index_key unique (document_id, part_index)
);

create index if not exists document_summary_parts_claim_idx
  on public.document_summary_parts (document_id, status, part_index);

create index if not exists document_summary_parts_lease_idx
  on public.document_summary_parts (lease_until)
  where status = 'running';

create index if not exists document_summary_parts_job_idx
  on public.document_summary_parts (job_id);

alter table public.document_summary_parts enable row level security;
revoke all on public.document_summary_parts from anon, authenticated;
grant all on public.document_summary_parts to service_role;

-- Records the split. Idempotent: seeding a document twice inserts nothing the second time, so a run
-- that dies between the split and the first claim cannot re-split the book or duplicate a range.
--
-- Units per part = max(20, ceil(total / 120)): twenty is the smallest unit worth a model call, and a
-- hundred and twenty parts is the most a merge can hold, so past about 2,400 units the parts grow
-- instead of multiplying.
create or replace function public.seed_document_summary_parts(
  p_document_id uuid,
  p_user_id uuid,
  p_job_id uuid,
  p_total_units integer,
  p_units_per_part integer default null,
  p_unit text default 'page'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := coalesce(p_total_units, 0);
  v_unit text := coalesce(nullif(trim(p_unit), ''), 'page');
  v_per integer;
  v_owner uuid;
  v_inserted integer := 0;
begin
  if p_document_id is null or p_user_id is null then
    raise exception 'invalid_document_owner' using errcode = '22023';
  end if;
  if v_unit not in ('page', 'part') then
    raise exception 'invalid_unit' using errcode = '22023';
  end if;
  if v_total < 1 then
    return 0;
  end if;

  select d.user_id into v_owner from public.reference_documents as d where d.id = p_document_id;
  if v_owner is null or v_owner <> p_user_id then
    raise exception 'document_not_owned' using errcode = '42501';
  end if;

  v_per := coalesce(nullif(p_units_per_part, 0), greatest(20, ceil(v_total::numeric / 120)::integer));
  if v_per < 1 then
    v_per := 1;
  end if;

  insert into public.document_summary_parts
    (document_id, job_id, user_id, part_index, unit, from_unit, to_unit)
  select p_document_id,
         p_job_id,
         p_user_id,
         g.i,
         v_unit,
         g.i * v_per + 1,
         least(v_total, (g.i + 1) * v_per)
    from generate_series(0, ceil(v_total::numeric / v_per)::integer - 1) as g(i)
  on conflict on constraint document_summary_parts_index_key do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- Claims parts for one worker, and records the split in the same call.
--
-- The seed runs inside this statement's transaction, so "the split exists" and "a worker holds the
-- work" cannot come apart: there is no window in which a job has opened the book and nothing knows
-- how it is divided. Callers that only need to read the table pass no count and nothing is seeded.
create or replace function public.claim_document_summary_parts(
  p_document_id uuid,
  p_user_id uuid,
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 90,
  p_job_id uuid default null,
  p_total_units integer default null,
  p_unit text default 'page'
)
returns setof public.document_summary_parts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10));
  v_lease integer := greatest(30, least(coalesce(p_lease_seconds, 90), 900));
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;
  if p_document_id is null or p_user_id is null then
    raise exception 'invalid_document_owner' using errcode = '22023';
  end if;

  if p_total_units is not null and p_total_units > 0 then
    perform public.seed_document_summary_parts(p_document_id, p_user_id, p_job_id, p_total_units, null, p_unit);
  end if;

  -- A part whose lease ran out with its attempts spent is dead. It becomes terminal here so the
  -- merge is not held open by a part nobody is going to finish.
  update public.document_summary_parts as p
     set status = 'failed',
         error_code = coalesce(p.error_code, 'part_lease_expired'),
         lease_until = null,
         updated_at = now()
   where p.document_id = p_document_id
     and p.user_id = p_user_id
     and p.status = 'running'
     and p.lease_until <= now()
     and p.attempts >= p.max_attempts;

  return query
  with candidates as (
    select p.id
      from public.document_summary_parts as p
     where p.document_id = p_document_id
       and p.user_id = p_user_id
       and p.attempts < p.max_attempts
       and (
         p.status = 'pending'
         or p.status = 'failed'
         or (p.status = 'running' and p.lease_until <= now())
       )
     order by p.part_index
     for update skip locked
     limit v_limit
  )
  update public.document_summary_parts as p
     set status = 'running',
         attempts = p.attempts + 1,
         claimed_by = p_worker_id,
         claimed_at = now(),
         lease_until = now() + make_interval(secs => v_lease),
         error_code = null,
         updated_at = now()
    from candidates as c
   where p.id = c.id
  returning p.*;
end;
$$;

-- Ends one part, and only for the worker that holds it.
--
-- A worker whose lease ran out has been replaced; its answer must not land on the part the new owner
-- is reading. The row is updated only where the claim still names this worker and the part is still
-- running, so a late finish is refused instead of overwriting.
create or replace function public.finish_document_summary_part(
  p_part_id uuid,
  p_worker_id text,
  p_status text,
  p_summary text default null,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := lower(coalesce(p_status, ''));
  v_updated integer := 0;
begin
  if v_status not in ('done', 'failed') then
    raise exception 'invalid_part_status' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_worker_id)), 0) = 0 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;

  update public.document_summary_parts as p
     set status = v_status,
         summary = case when v_status = 'done' then coalesce(p_summary, '') else p.summary end,
         error_code = case when v_status = 'failed' then left(coalesce(p_error_code, 'part_failed'), 120) else null end,
         lease_until = null,
         updated_at = now()
   where p.id = p_part_id
     and p.claimed_by = p_worker_id
     and p.status = 'running';

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.seed_document_summary_parts(uuid, uuid, uuid, integer, integer, text) from public, anon, authenticated;
revoke all on function public.claim_document_summary_parts(uuid, uuid, text, integer, integer, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.finish_document_summary_part(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.seed_document_summary_parts(uuid, uuid, uuid, integer, integer, text) to service_role;
grant execute on function public.claim_document_summary_parts(uuid, uuid, text, integer, integer, uuid, integer, text) to service_role;
grant execute on function public.finish_document_summary_part(uuid, text, text, text, text) to service_role;

-- The properties this migration claims, asserted as it is applied: the table is closed to clients,
-- the parts cannot outlive their document, and the split cannot hold two rows for one index.
do $verify$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ')
    into v_missing
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'document_summary_parts'
    and c.relrowsecurity is false;
  if v_missing is not null then
    raise exception 'document summary parts: RLS is off on %', v_missing;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'document_summary_parts_document_id_fkey'
      and confdeltype = 'c'
  ) then
    raise exception 'document summary parts: parts are not deleted with their document';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'document_summary_parts_index_key'
      and contype = 'u'
  ) then
    raise exception 'document summary parts: one row per part index is not enforced';
  end if;
end
$verify$;

comment on table public.document_summary_parts is
  'The recorded split of a document for summarisation: one row per fixed range, one owner at a time, service_role only.';
comment on function public.claim_document_summary_parts(uuid, uuid, text, integer, integer, uuid, integer, text) is
  'Seeds the split and leases up to ten unowned or expired parts with SKIP LOCKED; service_role only.';

commit;
