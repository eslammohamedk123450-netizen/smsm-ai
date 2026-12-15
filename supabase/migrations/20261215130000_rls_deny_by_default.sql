-- Stage 1: row level security on, deny by default, on the tables that had none.
--
-- These eighteen tables had RLS disabled. None of them is granted to a client role today, so this
-- changes nothing a user or a lane can currently do - it removes the second lock's absence. A table
-- with RLS on and no policy denies every role except the table owner and a role with BYPASSRLS,
-- which is exactly the set that reads them now: the service role inside the edge functions, and
-- postgres.
--
-- suly_profiles is in this list deliberately, and it stays closed after this migration.
--
-- It is the one table here that a signed-in user will eventually want to read their own row from, so
-- the obvious next step is the wrong one: grant SELECT to authenticated and add `using (id = auth.uid())`.
-- That is backwards for this table. It has no client grants at all today, so it is already unreadable
-- by every client role; adding the grant so that a policy has something to demonstrate would widen a
-- table to make a rule look satisfied, and it would put the whole profile row in front of the owner's
-- own token for the first time. What the app actually needs is a decision about which columns, made in
-- stage 2, not a side effect of this migration.
--
-- So: leave suly_profiles closed, and leave the test asserting the stronger property - no client grants
-- of any kind - rather than "a stranger sees no rows", which a dropped policy also passes.
--
-- The RLS above is still right and still needed: it is the second lock behind the absent grant.
--
-- What this cannot break, checked before writing it:
--   - no client role (anon, authenticated) holds any privilege on any of these tables, so no client
--     query that works today stops working;
--   - the SECURITY DEFINER functions that read them run as their owner, which is not subject to
--     these policies;
--   - nothing in the repo reads them with a user's token.
--
-- Rollback: supabase/rollbacks/20261215130000_rls_deny_by_default_rollback.sql

begin;

alter table public.cloudinary_integration_settings        enable row level security;
alter table public.composio_integration_settings          enable row level security;
alter table public.github_app                             enable row level security;
alter table public.github_connect_states                  enable row level security;
alter table public.github_connections                     enable row level security;
alter table public.invite_code_state_attempts             enable row level security;
alter table public.suly_admins                            enable row level security;
alter table public.suly_connector_failures                enable row level security;
alter table public.suly_daily_credit_grants               enable row level security;
alter table public.suly_key_allowance                     enable row level security;
alter table public.suly_media_model_capability_evidence   enable row level security;
alter table public.suly_model_score                       enable row level security;
alter table public.suly_order_decision                    enable row level security;
alter table public.suly_profiles                          enable row level security;
alter table public.supabase_connections                   enable row level security;
alter table public.supabase_oauth_app                     enable row level security;
alter table public.supabase_oauth_states                  enable row level security;
alter table public.tavily_integration_settings            enable row level security;

-- The property this stage claims, asserted at the moment it is applied: no public table is left
-- without RLS. If a table is added later without it, this migration will not catch it - the
-- isolation regression test is what catches that, and it runs separately.
do $verify$
declare
  v_open text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into v_open
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if v_open is not null then
    raise exception 'tables still without RLS after this migration: %', v_open;
  end if;
end;
$verify$;

commit;
