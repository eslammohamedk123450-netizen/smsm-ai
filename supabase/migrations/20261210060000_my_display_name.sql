-- The name a person set inside the app was unreachable to the app itself.
--
-- `suly_profiles` has RLS on and no policies, so the app's own select returned nothing and the
-- account screen fell back to the name the identity provider wrote at signup. On the owner's
-- account that fallback is a mangled-looking Google display name, while the profile row holds the
-- name he actually chose. This adds one narrow function that returns the caller's own display name
-- and nothing else; the table's policies stay exactly as they are.

create or replace function public.suly_my_display_name()
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_name text;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select nullif(btrim(p.full_name), '') into v_name
    from public.suly_profiles p
   where p.id = v_user;
  return v_name;
end;
$$;

revoke all on function public.suly_my_display_name() from public;
grant execute on function public.suly_my_display_name() to authenticated, service_role;
