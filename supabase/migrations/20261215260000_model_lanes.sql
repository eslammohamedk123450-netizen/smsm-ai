-- One table for where work goes, read by the router and by the worker.
--
-- His policy, 15 Dec: chat is gpt-6-luna and only luna; everything behind the chat is free. The
-- document runner pinned provider 9 and stopped the whole product when that key hit its spending
-- limit, which is the mistake this table removes: no path names a provider id again, and a refusal
-- moves to the next model in that lane's own order and never across lanes.
--
-- Two rules are enforced here rather than in code, so they cannot be forgotten in a new caller:
--   * the chat lane can never be empty, because an empty chat lane is the product not answering;
--   * no lane but chat may contain luna (model 32), so the paid key cannot quietly return to a
--     background job.

create table if not exists public.suly_model_lanes (
  lane text primary key,
  models integer[] not null,
  note text,
  updated_at timestamp with time zone not null default now(),
  constraint suly_model_lanes_chat_not_empty
    check (lane <> 'chat' or coalesce(array_length(models, 1), 0) >= 1),
  constraint suly_model_lanes_luna_only_in_chat
    check (lane = 'chat' or not (32 = any (models)))
);

comment on table public.suly_model_lanes is
  'Where work goes: one ordered list of ai_models ids per lane. Read through suly_lane_models.';

insert into public.suly_model_lanes (lane, models, note) values
  ('chat', array[32], 'gpt-6-luna only. The only lane that may hold the paid key.'),
  ('document', array[13, 20, 3, 30], 'gemini-3.5-flash first: the largest free context, then deepseek, gemini-lite, agnes.'),
  ('judgement', array[3, 20], 'gemini-3.5-flash-lite: small, frequent, latency-sensitive extraction.'),
  ('tools', array[15, 20], 'qwen3.8-27b on Groq first: the fastest tool loop, planner and worker and reviewer.'),
  ('code', array[17, 15], 'gpt-oss-120b first: the strongest free reviewer for code.'),
  ('desks', array[20, 11], 'deepseek-v4-flash:free: long context at no cost for many small desk turns.'),
  ('vision', array[23], 'nemotron-3.5-super-vl:free: the only vision row in the table.')
on conflict (lane) do nothing;

create or replace function public.suly_lane_models(p_lane text)
returns integer[]
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_models integer[];
begin
  select l.models into v_models from public.suly_model_lanes l where l.lane = p_lane;
  if v_models is null then
    raise exception 'Unknown model lane: %', p_lane using errcode = 'P0002';
  end if;
  if coalesce(array_length(v_models, 1), 0) = 0 then
    raise exception 'Model lane is empty: %', p_lane using errcode = 'P0002';
  end if;
  return v_models;
end;
$function$;

revoke all on function public.suly_lane_models(text) from public;
grant execute on function public.suly_lane_models(text) to service_role;

-- Rollback: drop function public.suly_lane_models(text); drop table public.suly_model_lanes;
