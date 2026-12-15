-- The kind travels in the same call that creates the row.
--
-- A tool that creates the row and then patches it is two writes that can disagree. Adding p_kind to
-- suly_task_create_for means the row is born knowing what it is, and every existing caller keeps
-- working because the parameter defaults to 'task'.
--
-- The old ten-argument signature is dropped: CREATE OR REPLACE with a new parameter creates an
-- overload, and two overloads make a named-argument call ambiguous (42725 measured on the probe).
drop function if exists public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text);

create or replace function public.suly_task_create_for(
  p_user_id uuid, p_title text, p_brief text, p_cadence text default 'manual',
  p_at_time time default null, p_weekday smallint default null, p_interval_hours smallint default null,
  p_run_at timestamptz default null, p_timezone text default 'Africa/Cairo', p_source text default 'chat',
  p_kind text default 'task'
) returns public.user_tasks language plpgsql security definer set search_path to '' as $function$
declare
  v_cadence text := coalesce(nullif(btrim(lower(coalesce(p_cadence, ''))), ''), 'manual');
  v_tz text := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), 'Africa/Cairo');
  v_at time := case when lower(coalesce(p_cadence, '')) in ('daily', 'weekly') then p_at_time else null end;
  v_weekday smallint := case when lower(coalesce(p_cadence, '')) = 'weekly' then p_weekday else null end;
  v_interval smallint := case when lower(coalesce(p_cadence, '')) = 'every_hours' then p_interval_hours else null end;
  v_run_at timestamptz := case when lower(coalesce(p_cadence, '')) = 'once' then p_run_at else null end;
  v_row public.user_tasks;
begin
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_title, ''))) = 0 then raise exception 'title_required' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_brief, ''))) = 0 then raise exception 'brief_required' using errcode = '22023'; end if;

  insert into public.user_tasks (
    user_id, title, brief, state, cadence, at_time, weekday, interval_hours, run_at,
    timezone, next_run_at, source, kind
  )
  values (
    p_user_id, btrim(p_title), btrim(p_brief), 'active', v_cadence, v_at, v_weekday,
    v_interval, v_run_at, v_tz,
    public.suly_task_next_run(v_cadence, v_at, v_weekday, v_interval, v_run_at, v_tz, now()),
    case when p_source = 'site' then 'site' else 'chat' end,
    case when lower(coalesce(p_kind, '')) = 'reminder' then 'reminder' else 'task' end
  )
  returning * into v_row;

  return v_row;
end;
$function$;

-- The ACL does not survive the drop. This is the whole reason a signature change is never a
-- signature change: dropping the function took its grants with it, and the recreated one carried
-- Postgres's default, which is EXECUTE to PUBLIC. Measured live at 01:29 EET: proacl read
-- "=X/postgres | postgres=X/postgres | service_role=X/postgres" — the empty grantee is PUBLIC, and
-- the anon key ships in the site bundle, so any visitor could call this and choose whose account the
-- row landed in. Re-granted to service_role only; a fresh database now gets the same thing.
revoke all on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text, text) to service_role;
