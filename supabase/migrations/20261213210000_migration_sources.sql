-- 20261213210000_migration_sources.sql
--
-- Which file produced which ledger row, and the sha of the file that did.
--
-- The ledger records a version and a name, and tonight three lanes guessed wrong from those two
-- columns: 12 versions are shared by 30 files, six rows carry a name no file has, and three rows
-- name two migrations at once ("a + b"). A name can be guessed wrong; a sha cannot. So this table
-- records the mapping explicitly, one row per (version, file), with the file's sha256 at the moment
-- it was recorded.
--
-- It does not rewrite history. Applied files keep their names; the rows that already exist stay as
-- they are. This is the record of what is true, not a tidier version of it.

begin;

create table if not exists public.migration_sources (
  version text not null,
  file text not null,
  sha256 text not null,
  ledger_name text,
  recorded_at timestamptz not null default now(),
  note text,
  primary key (version, file)
);

alter table public.migration_sources enable row level security;
revoke all on public.migration_sources from anon, authenticated;
grant select, insert, update on public.migration_sources to service_role;

comment on table public.migration_sources is
  'One row per migration file: its version, its filename, its sha256, and the ledger name recorded for that version (null when no ledger row exists).';

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213210000', 'migration_sources')
on conflict (version) do nothing;
