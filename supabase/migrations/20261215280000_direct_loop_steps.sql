-- The loop's record, and where a turn that ran out of time continues from.
--
-- Two tables, both owned by the account:
--
-- 1. `suly_direct_steps` - one row per step of one turn, including the steps that did not run. It
--    carries her own arguments, a 200-character excerpt of what came back, the sizes, the error code,
--    the duration and the turn's wall clock at that moment. It deliberately does not carry the
--    document's own text: that is already in reference_documents, and a second copy is a second
--    place to leak from. Without this table a loop cannot be debugged or billed, which is why it is
--    part of the loop rather than a later addition.
--
-- 2. `suly_direct_resume` - one row per conversation. A turn that stops on its budget writes what it
--    finished, and the next turn reads it and continues instead of starting over. Two hours, because
--    a continuation is a continuation and not a to-do list; a resume that keeps firing is a loop.
--
-- Writes come from the service role only (the door). The account can read its own rows and nothing
-- else: there is no insert, update or delete policy here, so a signed-in client cannot forge a step
-- or a resume point.

begin;

create table if not exists public.suly_direct_steps (
  id bigserial primary key,
  request_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid,
  step_index integer not null,
  tool text not null,
  args jsonb not null default '{}'::jsonb,
  status text not null check (status in ('ok', 'failed', 'unknown_tool', 'timeout')),
  output_chars integer not null default 0,
  output_excerpt text,
  error_code text,
  duration_ms integer not null default 0,
  turn_ms integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists suly_direct_steps_request_idx on public.suly_direct_steps (request_id);
create index if not exists suly_direct_steps_conversation_idx on public.suly_direct_steps (conversation_id, created_at desc);

alter table public.suly_direct_steps enable row level security;

drop policy if exists suly_direct_steps_owner_read on public.suly_direct_steps;
create policy suly_direct_steps_owner_read on public.suly_direct_steps
  for select using (auth.uid() = user_id);

create table if not exists public.suly_direct_resume (
  conversation_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  objective text not null,
  done text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours'
);

alter table public.suly_direct_resume enable row level security;

drop policy if exists suly_direct_resume_owner_read on public.suly_direct_resume;
create policy suly_direct_resume_owner_read on public.suly_direct_resume
  for select using (auth.uid() = user_id);

commit;
