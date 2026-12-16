-- The door's four reads become one round trip.
--
-- Measured 16 Dec on the 18:32 turn: 2.66s from arrival to the claim, and the SQL behind those
-- reads costs 0.1-6ms each (system_settings 0.13ms, suly_profiles and suly_admins single-row
-- lookups, suly_conversations by primary key). The time is the four sequential PostgREST round
-- trips, not the queries. This function returns the same four facts in one call, in the order the
-- door uses them, so a plain chat turn makes one trip where it made four.
--
-- It is a convenience, never a new dependency: the router falls back to the four reads when this
-- call errors, so a broken function costs the turn nothing but the seconds it saved.
create or replace function public.suly_turn_preflight(
  p_user_id uuid,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_maintenance text;
  v_is_admin boolean;
  v_profile jsonb;
  v_conversation jsonb;
begin
  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22023';
  end if;

  select value into v_maintenance
  from public.system_settings
  where key = 'maintenance_mode';

  v_is_admin := exists (select 1 from public.suly_admins where user_id = p_user_id);

  select jsonb_build_object(
    'is_banned', p.is_banned,
    'full_name', p.full_name,
    'admitted_at', p.admitted_at,
    'gender', p.gender
  )
  into v_profile
  from public.suly_profiles p
  where p.id = p_user_id;

  if p_conversation_id is not null then
    select jsonb_build_object('id', c.id, 'is_test', c.is_test)
    into v_conversation
    from public.suly_conversations c
    where c.id = p_conversation_id and c.user_id = p_user_id;
  end if;

  return jsonb_build_object(
    'maintenance', v_maintenance,
    'is_admin', v_is_admin,
    'profile', v_profile,
    'conversation', v_conversation
  );
end;
$function$;

revoke all on function public.suly_turn_preflight(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_turn_preflight(uuid, uuid) to service_role;

-- Rollback:
--   drop function public.suly_turn_preflight(uuid, uuid);
