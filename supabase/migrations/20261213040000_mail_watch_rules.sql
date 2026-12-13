-- Mail watch rules: a rule the person states, a check that reads only, and a message when it matches.
--
-- The check rides the queue that already exists (job_type 'mail_check'): agent-task-scheduler asks
-- suly_mail_rules_due for the accounts whose rules are due, and one job per account reads that
-- account's new mail once, then filters the same batch for every rule it has. Ten rules cost one
-- read. Nothing here writes to a mailbox: the only Gmail call the checker makes is a list.
--
-- A monitor that stops watching silently is worse than no monitor, so every check reports back:
-- 'ok', 'failed' or 'no_connection', with a note the person is told once. A rule that cannot run
-- pauses itself and says why, instead of looking alive.

begin;

create table if not exists public.mail_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  watch_kind text not null,
  watch_value text,
  action text not null default 'tell',
  state text not null default 'active',
  pause_reason text,
  cadence_minutes smallint not null default 10,
  next_check_at timestamptz,
  cursor_at timestamptz,
  seen_ids jsonb not null default '[]'::jsonb,
  alerts_this_hour integer not null default 0,
  alerts_hour_started_at timestamptz,
  alerts_today integer not null default 0,
  alerts_day date,
  last_checked_at timestamptz,
  last_status text,
  last_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mail_rules_name_length check (length(btrim(name)) between 1 and 120),
  constraint mail_rules_kind_check check (watch_kind in ('sender', 'subject', 'label', 'any')),
  constraint mail_rules_value_check check (
    (watch_kind = 'any' and (watch_value is null or length(btrim(watch_value)) = 0))
    or (watch_kind <> 'any' and length(btrim(coalesce(watch_value, ''))) between 1 and 200)
  ),
  constraint mail_rules_action_check check (action in ('tell', 'summarise', 'draft')),
  constraint mail_rules_state_check check (state in ('active', 'paused')),
  constraint mail_rules_cadence_check check (cadence_minutes between 5 and 1440),
  constraint mail_rules_status_check check (last_status is null or last_status in ('ok', 'failed', 'no_connection'))
);

comment on table public.mail_rules is
  'One rule per thing the person wants watched in their mail: what to watch, what to do, how often.';

create index if not exists mail_rules_due_idx
  on public.mail_rules (next_check_at)
  where state = 'active' and next_check_at is not null;

create index if not exists mail_rules_owner_idx
  on public.mail_rules (user_id, state, created_at desc);

create table if not exists public.mail_rule_alerts (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.mail_rules (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id text not null,
  thread_id text,
  subject text,
  from_address text,
  received_at timestamptz,
  action text not null,
  delivered boolean not null default false,
  note text,
  created_at timestamptz not null default now()
);

comment on table public.mail_rule_alerts is
  'One row per message a rule acted on. The cap reads this table, and it is what stops a noisy sender from becoming a flood.';

create unique index if not exists mail_rule_alerts_once_uidx
  on public.mail_rule_alerts (rule_id, message_id);

create index if not exists mail_rule_alerts_owner_idx
  on public.mail_rule_alerts (user_id, created_at desc);

alter table public.mail_rules enable row level security;
alter table public.mail_rule_alerts enable row level security;

revoke all on table public.mail_rules from public, anon, authenticated;
revoke all on table public.mail_rule_alerts from public, anon, authenticated;
grant all on table public.mail_rules to service_role;
grant all on table public.mail_rule_alerts to service_role;

-- ---------------------------------------------------------------------------------------------
-- The person's side: state a rule, change it, switch it off. Owner-scoped, same shape as tasks.
-- ---------------------------------------------------------------------------------------------

create or replace function public.suly_mail_rule_create_for(
  p_user_id uuid,
  p_name text,
  p_watch_kind text,
  p_watch_value text default null,
  p_action text default 'tell',
  p_cadence_minutes integer default 10
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := btrim(lower(coalesce(p_watch_kind, '')));
  v_action text := btrim(lower(coalesce(p_action, 'tell')));
  v_cadence integer := greatest(5, least(coalesce(p_cadence_minutes, 10), 1440));
  v_row public.mail_rules;
begin
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'name_required' using errcode = '22023';
  end if;
  if v_kind not in ('sender', 'subject', 'label', 'any') then
    raise exception 'invalid_watch_kind' using errcode = '22023';
  end if;
  if v_action not in ('tell', 'summarise', 'draft') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if v_kind <> 'any' and length(btrim(coalesce(p_watch_value, ''))) = 0 then
    raise exception 'watch_value_required' using errcode = '22023';
  end if;

  -- The first check looks back only a short way, never at the whole mailbox: a new rule starts
  -- from now, so he is never flooded with a year of old mail the moment he states it.
  insert into public.mail_rules (user_id, name, watch_kind, watch_value, action, state, cadence_minutes, next_check_at, cursor_at)
  values (
    p_user_id,
    btrim(p_name),
    v_kind,
    case when v_kind = 'any' then null else btrim(p_watch_value) end,
    v_action,
    'active',
    v_cadence,
    now(),
    now()
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_mail_rule_create_for(uuid, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.suly_mail_rule_create_for(uuid, text, text, text, text, integer) to service_role;

create or replace function public.suly_mail_rule_state_for(
  p_user_id uuid,
  p_rule_id uuid,
  p_state text
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text := btrim(lower(coalesce(p_state, '')));
  v_row public.mail_rules;
begin
  if v_state not in ('active', 'paused') then
    raise exception 'invalid_state' using errcode = '22023';
  end if;

  update public.mail_rules
     set state = v_state,
         pause_reason = case when v_state = 'paused' then 'switched_off_by_person' else null end,
         next_check_at = case when v_state = 'active' then now() else null end,
         updated_at = now()
   where id = p_rule_id and user_id = p_user_id
  returning * into v_row;

  if not found then
    raise exception 'rule_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.suly_mail_rule_state_for(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.suly_mail_rule_state_for(uuid, uuid, text) to service_role;

create or replace function public.suly_mail_rule_edit_for(
  p_user_id uuid,
  p_rule_id uuid,
  p_name text default null,
  p_watch_kind text default null,
  p_watch_value text default null,
  p_action text default null,
  p_cadence_minutes integer default null
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.mail_rules;
  v_kind text;
  v_action text;
begin
  select * into v_row from public.mail_rules where id = p_rule_id and user_id = p_user_id;
  if not found then
    raise exception 'rule_not_found' using errcode = 'P0002';
  end if;

  v_kind := coalesce(nullif(btrim(lower(coalesce(p_watch_kind, ''))), ''), v_row.watch_kind);
  v_action := coalesce(nullif(btrim(lower(coalesce(p_action, ''))), ''), v_row.action);
  if v_kind not in ('sender', 'subject', 'label', 'any') then
    raise exception 'invalid_watch_kind' using errcode = '22023';
  end if;
  if v_action not in ('tell', 'summarise', 'draft') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  update public.mail_rules
     set name = coalesce(nullif(btrim(coalesce(p_name, '')), ''), name),
         watch_kind = v_kind,
         watch_value = case when v_kind = 'any' then null else coalesce(nullif(btrim(coalesce(p_watch_value, '')), ''), watch_value) end,
         action = v_action,
         cadence_minutes = greatest(5, least(coalesce(p_cadence_minutes, cadence_minutes), 1440)),
         next_check_at = case when state = 'active' then now() else null end,
         updated_at = now()
   where id = p_rule_id and user_id = p_user_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_mail_rule_edit_for(uuid, uuid, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.suly_mail_rule_edit_for(uuid, uuid, text, text, text, text, integer) to service_role;

create or replace function public.suly_mail_rule_delete_for(p_user_id uuid, p_rule_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.mail_rules where id = p_rule_id and user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.suly_mail_rule_delete_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_mail_rule_delete_for(uuid, uuid) to service_role;

create or replace function public.suly_mail_rules_for(p_user_id uuid)
returns setof public.mail_rules
language sql
security definer
set search_path = ''
stable
as $$
  select * from public.mail_rules
   where user_id = p_user_id
   order by case state when 'active' then 0 else 1 end, created_at desc;
$$;

revoke all on function public.suly_mail_rules_for(uuid) from public, anon, authenticated;
grant execute on function public.suly_mail_rules_for(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The checker's side.
-- ---------------------------------------------------------------------------------------------

-- One row per account that has a rule due, carrying every active rule that account has, so one
-- Gmail read serves all of them. The due rules are advanced here, so a slow check cannot double-run.
create or replace function public.suly_mail_rules_due(p_limit integer default 5)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_user uuid;
  v_rules jsonb;
begin
  for v_user in
    select distinct r.user_id
      from public.mail_rules r
     where r.state = 'active' and r.next_check_at is not null and r.next_check_at <= now()
     order by r.user_id
     limit v_limit
  loop
    select jsonb_agg(to_jsonb(r) order by r.created_at)
      into v_rules
      from public.mail_rules r
     where r.user_id = v_user and r.state = 'active';

    update public.mail_rules
       set next_check_at = now() + make_interval(mins => cadence_minutes),
           updated_at = now()
     where user_id = v_user and state = 'active'
       and next_check_at is not null and next_check_at <= now();

    return next jsonb_build_object('user_id', v_user, 'rules', v_rules);
  end loop;
  return;
end;
$$;

revoke all on function public.suly_mail_rules_due(integer) from public, anon, authenticated;
grant execute on function public.suly_mail_rules_due(integer) to service_role;

-- What a check came back with. `p_seen_ids` is merged into the rule's short id list, which is what
-- keeps a message from being acted on twice when two checks overlap or a run is retried.
create or replace function public.suly_mail_rule_report(
  p_rule_id uuid,
  p_status text,
  p_note text default null,
  p_cursor_at timestamptz default null,
  p_seen_ids jsonb default '[]'::jsonb
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := btrim(lower(coalesce(p_status, 'ok')));
  v_row public.mail_rules;
  v_ids jsonb;
begin
  if v_status not in ('ok', 'failed', 'no_connection') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  select * into v_row from public.mail_rules where id = p_rule_id;
  if not found then
    raise exception 'rule_not_found' using errcode = 'P0002';
  end if;

  -- Keep the newest 40 ids: enough to de-duplicate a batch, small enough to stay a cheap row.
  select coalesce(jsonb_agg(value order by ord desc), '[]'::jsonb)
    into v_ids
    from (
      select value, row_number() over () as ord
        from jsonb_array_elements(
          case when jsonb_typeof(coalesce(p_seen_ids, '[]'::jsonb)) = 'array' then coalesce(p_seen_ids, '[]'::jsonb) else '[]'::jsonb end
          || case when jsonb_typeof(v_row.seen_ids) = 'array' then v_row.seen_ids else '[]'::jsonb end
        )
       limit 40
    ) merged;

  update public.mail_rules
     set last_status = v_status,
         last_note = left(coalesce(p_note, ''), 400),
         last_checked_at = now(),
         cursor_at = greatest(coalesce(p_cursor_at, cursor_at), coalesce(cursor_at, p_cursor_at)),
         seen_ids = v_ids,
         -- A rule that cannot run stops rather than pretending, and says why.
         state = case when v_status = 'ok' then state else 'paused' end,
         pause_reason = case when v_status = 'ok' then pause_reason else v_status end,
         next_check_at = case when v_status = 'ok' then now() + make_interval(mins => cadence_minutes) else null end,
         updated_at = now()
   where id = p_rule_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_mail_rule_report(uuid, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.suly_mail_rule_report(uuid, text, text, timestamptz, jsonb) to service_role;

-- The cap, taken atomically. Five an hour and twenty a day per rule, sixty a day per account; the
-- answer says no and why, and the caller tells the person instead of going quiet.
create or replace function public.suly_mail_alert_take(p_rule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule public.mail_rules;
  v_hour integer := 5;
  v_day integer := 20;
  v_account_day integer := 60;
  v_account_today integer;
begin
  select * into v_rule from public.mail_rules where id = p_rule_id for update;
  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'rule_not_found');
  end if;

  if v_rule.alerts_day is distinct from current_date then
    v_rule.alerts_today := 0;
  end if;
  if v_rule.alerts_hour_started_at is null or v_rule.alerts_hour_started_at < now() - interval '1 hour' then
    v_rule.alerts_this_hour := 0;
    v_rule.alerts_hour_started_at := now();
  end if;

  if v_rule.alerts_this_hour >= v_hour then
    update public.mail_rules
       set state = 'paused', pause_reason = 'hour_cap', next_check_at = null, updated_at = now()
     where id = p_rule_id;
    return jsonb_build_object('allowed', false, 'reason', 'hour_cap', 'limit', v_hour);
  end if;

  if v_rule.alerts_today >= v_day then
    update public.mail_rules
       set state = 'paused', pause_reason = 'day_cap', next_check_at = null, updated_at = now()
     where id = p_rule_id;
    return jsonb_build_object('allowed', false, 'reason', 'day_cap', 'limit', v_day);
  end if;

  select count(*) into v_account_today
    from public.mail_rule_alerts a
   where a.user_id = v_rule.user_id and a.created_at >= date_trunc('day', now());
  if v_account_today >= v_account_day then
    update public.mail_rules
       set state = 'paused', pause_reason = 'account_day_cap', next_check_at = null, updated_at = now()
     where id = p_rule_id;
    return jsonb_build_object('allowed', false, 'reason', 'account_day_cap', 'limit', v_account_day);
  end if;

  update public.mail_rules
     set alerts_this_hour = v_rule.alerts_this_hour + 1,
         alerts_hour_started_at = coalesce(v_rule.alerts_hour_started_at, now()),
         alerts_today = v_rule.alerts_today + 1,
         alerts_day = current_date,
         updated_at = now()
   where id = p_rule_id;

  return jsonb_build_object('allowed', true, 'hour_left', v_hour - v_rule.alerts_this_hour - 1, 'day_left', v_day - v_rule.alerts_today - 1);
end;
$$;

revoke all on function public.suly_mail_alert_take(uuid) from public, anon, authenticated;
grant execute on function public.suly_mail_alert_take(uuid) to service_role;

create or replace function public.suly_mail_alert_record(
  p_rule_id uuid,
  p_message_id text,
  p_subject text default null,
  p_from_address text default null,
  p_received_at timestamptz default null,
  p_action text default 'tell',
  p_delivered boolean default false,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule public.mail_rules;
begin
  select * into v_rule from public.mail_rules where id = p_rule_id;
  if not found then
    return false;
  end if;

  insert into public.mail_rule_alerts (rule_id, user_id, message_id, subject, from_address, received_at, action, delivered, note)
  values (
    p_rule_id, v_rule.user_id, left(coalesce(p_message_id, ''), 200),
    left(coalesce(p_subject, ''), 300), left(coalesce(p_from_address, ''), 320),
    p_received_at, coalesce(nullif(btrim(coalesce(p_action, '')), ''), 'tell'), coalesce(p_delivered, false),
    left(coalesce(p_note, ''), 400)
  )
  on conflict (rule_id, message_id) do nothing;

  return found;
end;
$$;

revoke all on function public.suly_mail_alert_record(uuid, text, text, text, timestamptz, text, boolean, text) from public, anon, authenticated;
grant execute on function public.suly_mail_alert_record(uuid, text, text, text, timestamptz, text, boolean, text) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The doors the site and the bot's tools use.
-- ---------------------------------------------------------------------------------------------

create or replace function public.suly_mail_rules_self()
returns setof public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query select * from public.suly_mail_rules_for(v_user);
end;
$$;

create or replace function public.suly_mail_rule_create(
  p_name text,
  p_watch_kind text,
  p_watch_value text default null,
  p_action text default 'tell',
  p_cadence_minutes integer default 10
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_mail_rule_create_for(v_user, p_name, p_watch_kind, p_watch_value, p_action, p_cadence_minutes);
end;
$$;

create or replace function public.suly_mail_rule_state(p_rule_id uuid, p_state text)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_mail_rule_state_for(v_user, p_rule_id, p_state);
end;
$$;

create or replace function public.suly_mail_rule_edit(
  p_rule_id uuid,
  p_name text default null,
  p_watch_kind text default null,
  p_watch_value text default null,
  p_action text default null,
  p_cadence_minutes integer default null
)
returns public.mail_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_mail_rule_edit_for(v_user, p_rule_id, p_name, p_watch_kind, p_watch_value, p_action, p_cadence_minutes);
end;
$$;

create or replace function public.suly_mail_rule_delete(p_rule_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_mail_rule_delete_for(v_user, p_rule_id);
end;
$$;

revoke all on function public.suly_mail_rules_self() from public, anon;
revoke all on function public.suly_mail_rule_create(text, text, text, text, integer) from public, anon;
revoke all on function public.suly_mail_rule_state(uuid, text) from public, anon;
revoke all on function public.suly_mail_rule_edit(uuid, text, text, text, text, integer) from public, anon;
revoke all on function public.suly_mail_rule_delete(uuid) from public, anon;

grant execute on function public.suly_mail_rules_self() to authenticated, service_role;
grant execute on function public.suly_mail_rule_create(text, text, text, text, integer) to authenticated, service_role;
grant execute on function public.suly_mail_rule_state(uuid, text) to authenticated, service_role;
grant execute on function public.suly_mail_rule_edit(uuid, text, text, text, text, integer) to authenticated, service_role;
grant execute on function public.suly_mail_rule_delete(uuid) to authenticated, service_role;

commit;
