-- What a turn costs, stored with the date it was read and where it came from.
--
-- He runs on a tight budget and "unknown per million" is the one column he would use to decide when
-- this can go to people. Prices are facts from the provider's own page, so each row carries the day
-- it was read and its source. A provider that publishes no per-token price gets a null with a reason,
-- never an estimate.
--
-- Two corrections from reading the pages (15 Dec):
--   * deepseek-v4-flash:free is NOT free. The name is accepted, served by V4.1-Flash-1214, and billed
--     at the Flash price with an off-peak and a peak tier. Nothing may print the word free for it.
--   * gemini-3.5-flash is not on Google's published list, and our own record has zero attempts on it.

create table if not exists public.suly_model_prices (
  model_id integer primary key references public.ai_models (id) on delete cascade,
  currency text not null,
  input_per_million numeric(12, 6),
  output_per_million numeric(12, 6),
  input_peak_per_million numeric(12, 6),
  output_peak_per_million numeric(12, 6),
  source text not null,
  read_on date not null,
  note text
);

comment on table public.suly_model_prices is
  'Per-million prices as published by the provider, with the day they were read. Null means the provider publishes no per-token price, and the note says why.';

insert into public.suly_model_prices
  (model_id, currency, input_per_million, output_per_million, input_peak_per_million, output_peak_per_million, source, read_on, note)
values
  (32, 'EGP', 5.8, 29, null, null, 'GateAI pricing page', '2026-12-15', 'GateAI publishes in Egyptian pounds only. No USD figure, and it is not converted.'),
  (3, 'USD', 0.30, 2.50, null, null, 'Google Gemini API pricing', '2026-12-15', 'gemini-3.5-flash-lite.'),
  (15, 'USD', 0.80, 4.00, null, null, 'Groq pricing', '2026-12-15', 'qwen3.8-27b.'),
  (17, 'USD', 0.15, 0.60, null, null, 'Groq pricing', '2026-12-15', 'gpt-oss-120b.'),
  (20, 'USD', 0.15, 0.60, 0.30, 1.20, 'DeepSeek pricing', '2026-12-15', 'deepseek-v4-flash is billed, not free: served by V4.1-Flash-1214. Off-peak 0.15 in / 0.60 out, peak 0.30 in / 1.20 out per million.'),
  (23, 'USD', null, null, null, null, 'NVIDIA', '2026-12-15', 'NVIDIA publishes no per-token price for its own endpoint; partner prices are not ours to use.'),
  (13, 'USD', null, null, null, null, 'Google Gemini API pricing', '2026-12-15', 'gemini-3.5-flash is not on Google''s published model list and has zero attempts in our record. No price because the model could not be confirmed.')
on conflict (model_id) do update set
  currency = excluded.currency,
  input_per_million = excluded.input_per_million,
  output_per_million = excluded.output_per_million,
  input_peak_per_million = excluded.input_peak_per_million,
  output_peak_per_million = excluded.output_peak_per_million,
  source = excluded.source,
  read_on = excluded.read_on,
  note = excluded.note;

-- What one attempt cost, from its own tokens and its model's price. Null when the price is null:
-- an unpriced model is an unknown bill, not a free one.
create or replace function public.suly_attempt_cost_usd(
  p_model_id integer,
  p_prompt_tokens integer,
  p_completion_tokens integer,
  p_peak boolean default true
)
returns numeric
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select case
    when p.currency <> 'USD' then null
    when coalesce(p.input_per_million, p.input_peak_per_million) is null then null
    else round(
      (
        coalesce(p_prompt_tokens, 0) *
          (case when coalesce(p_peak, true) then coalesce(p.input_peak_per_million, p.input_per_million) else p.input_per_million end)
        + coalesce(p_completion_tokens, 0) *
          (case when coalesce(p_peak, true) then coalesce(p.output_peak_per_million, p.output_per_million) else p.output_per_million end)
      ) / 1000000.0,
      6
    )
  end
  from public.suly_model_prices p
  where p.model_id = p_model_id;
$function$;

revoke all on function public.suly_attempt_cost_usd(integer, integer, integer, boolean) from public;
grant execute on function public.suly_attempt_cost_usd(integer, integer, integer, boolean) to service_role;

-- Rollback: drop function public.suly_attempt_cost_usd(integer, integer, integer, boolean);
--   drop table public.suly_model_prices;
