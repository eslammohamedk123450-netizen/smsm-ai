-- A reminder asked for once is one row, however many times the tool is called for it.
--
-- Measured on 16 Dec on one build: «فكرني أشرب مياه بعد عشر دقايق» wrote a row and confirmed it,
-- while «فكريني بعد عشر دقايق أشرب مياه» and «نبهني الساعة ١١ إن عندي مكالمة» answered «هفكرك» with no
-- row at all. A tool called twice in a turn - or a turn the client retried - could make two rows or
-- none, and nothing in the row could tell a second call from a second request.
--
-- The key is the inbound message id the webhook already holds: not a turn id, not anything the model
-- produces. Nullable on purpose, so a site-created task and any caller without a message id keep
-- today's behaviour, and a genuinely new message still makes its own row.
alter table public.user_tasks add column if not exists request_key text;

create unique index if not exists user_tasks_request_key_uniq
  on public.user_tasks (user_id, request_key)
  where request_key is not null;

-- The writer stops being a bare insert. It inserts, and on a repeat for the same request it returns
-- the row that already exists, so the second, third and fourth call all answer ok with the same row
-- and four reminders for one request become one. The caller cannot tell, and does not need to.
create or replace function public.suly_task_create_for(
  p_user_id uuid, p_title text, p_brief text, p_cadence text default 'manual',
  p_at_time time default null, p_weekday smallint default null, p_interval_hours smallint default null,
  p_run_at timestamptz default null, p_timezone text default 'Africa/Cairo', p_source text default 'chat',
  p_kind text default 'task', p_request_key text default null
) returns public.user_tasks language plpgsql security definer set search_path to '' as $function$
declare
  v_cadence text := coalesce(nullif(btrim(lower(coalesce(p_cadence, ''))), ''), 'manual');
  v_tz text := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), 'Africa/Cairo');
  v_at time := case when lower(coalesce(p_cadence, '')) in ('daily', 'weekly') then p_at_time else null end;
  v_weekday smallint := case when lower(coalesce(p_cadence, '')) = 'weekly' then p_weekday else null end;
  v_interval smallint := case when lower(coalesce(p_cadence, '')) = 'every_hours' then p_interval_hours else null end;
  v_run_at timestamptz := case when lower(coalesce(p_cadence, '')) = 'once' then p_run_at else null end;
  v_key text := nullif(btrim(coalesce(p_request_key, '')), '');
  v_row public.user_tasks;
begin
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_title, ''))) = 0 then raise exception 'title_required' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_brief, ''))) = 0 then raise exception 'brief_required' using errcode = '22023'; end if;

  insert into public.user_tasks (
    user_id, title, brief, state, cadence, at_time, weekday, interval_hours, run_at,
    timezone, next_run_at, source, kind, request_key
  )
  values (
    p_user_id, btrim(p_title), btrim(p_brief), 'active', v_cadence, v_at, v_weekday,
    v_interval, v_run_at, v_tz,
    public.suly_task_next_run(v_cadence, v_at, v_weekday, v_interval, v_run_at, v_tz, now()),
    case when p_source = 'site' then 'site' else 'chat' end,
    case when lower(coalesce(p_kind, '')) = 'reminder' then 'reminder' else 'task' end,
    v_key
  )
  on conflict (user_id, request_key) where request_key is not null do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row
      from public.user_tasks
     where user_id = p_user_id and request_key = v_key;
  end if;

  return v_row;
end;
$function$;

-- The old signature is dropped so a caller cannot land on the version that has no request key, and
-- the ACL is re-stated because the drop takes the grants with it - the same trap that left this
-- function executable by PUBLIC on 16 Dec at 01:29.
drop function if exists public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text, text);
revoke all on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text, text, text) from public, anon, authenticated;
grant execute on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text, text, text) to service_role;
