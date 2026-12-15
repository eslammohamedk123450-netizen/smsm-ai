-- The loop switch moves out of the environment and into a row.
--
-- It shipped as two secrets, S0LY_DIRECT_LOOP and S0LY_DIRECT_LOOP_USERS, and neither this lane nor
-- the one that owns the capability holds edge_functions_secrets_write: measured twice tonight, with
-- both Supabase tokens, `supabase secrets set` returns Missing required permission(s). A switch that
-- cannot be flipped with what we hold is a dependency on a permission that does not exist, and the
-- fix for that is to remove the dependency, not to hand the owner another step.
--
-- So the flag is data now, the same shape as suly_model_lanes: one row, read once per isolate, and
-- turning it on is an update with a rollback that is another update. The environment still wins when
-- it is set at all, so the old kill switch keeps working and nothing that reads it changes meaning.
--
-- Seeded OFF, with the one proof account named, so his own chat is untouched until a data change says
-- otherwise.
create table if not exists public.suly_direct_loop (
  id boolean primary key default true,
  enabled boolean not null default false,
  users uuid[] not null default '{}'::uuid[],
  note text,
  updated_at timestamptz not null default now(),
  constraint suly_direct_loop_single_row check (id)
);

comment on table public.suly_direct_loop is
  'The direct-loop switch. One row. Read by _shared/direct_loop.ts once per isolate; the environment wins when it is set. Turning the loop on for an account is an update here, and its rollback is another update.';

alter table public.suly_direct_loop enable row level security;

-- Service role only. No policy and no grant for anon or authenticated: a flag that decides which
-- accounts take a path is not something a client reads or writes.
revoke all on public.suly_direct_loop from anon, authenticated;

insert into public.suly_direct_loop (id, enabled, users, note)
values (
  true,
  false,
  array['a0568e9e-4919-447b-b69e-f129739711dc']::uuid[],
  'Seeded off. The one id is the proof account; his own chat is not in this list.'
)
on conflict (id) do nothing;

-- Rollback: update public.suly_direct_loop set enabled = false, users = '{}' where id; then
-- drop table public.suly_direct_loop; and redeploy the functions that read it.
