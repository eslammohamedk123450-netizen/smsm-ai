-- 20261213232000_work_slice_self.sql
--
-- The work slice, for a signed-in page.
--
-- public.suly_work_slice(p_user_id, p_query, p_limit) takes the account as an argument,
-- because the router calls it with a user it already authenticated. A page cannot: the
-- account is whoever is signed in, and a page that passes a user id could pass someone
-- else's. So /worklog/ called the three-argument function with two arguments and got
-- PGRST202 from the REST layer, and the page quietly dropped its summary block.
--
-- public.suly_work_slice_self(p_query, p_limit) is the page's half: auth.uid() is the
-- account, and the project-admin gate is inside it exactly as in the router's version.
--
-- The two-argument form of the old name is kept as a delegate so the page that is live
-- right now starts working before it is published again. It is not a second
-- implementation - it calls the self function - so it cannot drift from the gate.

begin;

create or replace function public.suly_work_slice_self(
  p_query text default null,
  p_limit integer default 6
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select public.suly_work_slice(auth.uid(), p_query, p_limit);
$$;

revoke all on function public.suly_work_slice_self(text, integer) from public, anon;
grant execute on function public.suly_work_slice_self(text, integer) to authenticated, service_role;

create or replace function public.suly_work_slice(
  p_query text,
  p_limit integer default 6
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select public.suly_work_slice_self(p_query, p_limit);
$$;

revoke all on function public.suly_work_slice(text, integer) from public, anon;
grant execute on function public.suly_work_slice(text, integer) to authenticated, service_role;

comment on function public.suly_work_slice_self(text, integer) is
  'الشغل: the work slice for whoever is signed in. The project-admin gate is inside; a non-admin gets empty arrays, never an error.';

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213232000', 'work_slice_self')
on conflict (version) do nothing;
