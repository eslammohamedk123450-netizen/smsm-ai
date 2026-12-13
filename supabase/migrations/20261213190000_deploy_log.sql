-- 20261213190000_deploy_log.sql
--
-- One row per edge-function deploy: which function, from which commit, which version the platform
-- gave it, when, and by which lane. Tonight there was no record at all - what was live could only be
-- answered because the deploy command named its sha in the moment - and two lanes read a branch and
-- called it "the live head". A deploy that leaves no trace cannot be audited afterwards.
--
-- Nothing here is secret: a slug, a git sha, an integer version and a timestamp. The rows are
-- written by the deploy command with the service role and read by whoever asks the table.

begin;

create table if not exists public.deploy_log (
  id bigserial primary key,
  slug text not null,
  sha text not null,
  version integer,
  lane text,
  note text,
  deployed_at timestamptz not null default now()
);

create index if not exists deploy_log_slug_time_idx
  on public.deploy_log (slug, deployed_at desc);

alter table public.deploy_log enable row level security;

-- No policy on purpose: the log is written and read by the service role, never by a client.
revoke all on public.deploy_log from anon, authenticated;
grant select, insert on public.deploy_log to service_role;
grant usage on sequence public.deploy_log_id_seq to service_role;

comment on table public.deploy_log is
  'One row per edge-function deploy: slug, source sha, platform version, lane, time. Service role only.';

-- What is live now, per function: the newest row for each slug.
create or replace view public.deploy_live as
select distinct on (slug)
  slug,
  sha,
  version,
  lane,
  deployed_at
from public.deploy_log
order by slug, deployed_at desc;

revoke all on public.deploy_live from anon, authenticated;
grant select on public.deploy_live to service_role;

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213190000', 'deploy_log')
on conflict (version) do nothing;
