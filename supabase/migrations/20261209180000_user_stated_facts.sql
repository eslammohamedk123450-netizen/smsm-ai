-- Per-user identity: the facts a person types on their own account page.
--
-- The router reads these rows to answer as someone who knows the person, so the
-- table is owner-only in both directions: a session may read, add, edit and
-- remove its own rows and can never see another account's.
--
-- The second half lets a person delete the long-term memories the agent saved
-- from their own messages, which until now were readable but not removable.

begin;

create table if not exists public.suly_user_facts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  fact text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suly_user_facts_length_check check (char_length(btrim(fact)) between 1 and 280)
);

create index if not exists suly_user_facts_user_created_idx
  on public.suly_user_facts (user_id, created_at desc);

alter table public.suly_user_facts enable row level security;

drop policy if exists suly_user_facts_select_own on public.suly_user_facts;
create policy suly_user_facts_select_own on public.suly_user_facts
  for select using (auth.uid() = user_id);

drop policy if exists suly_user_facts_insert_own on public.suly_user_facts;
create policy suly_user_facts_insert_own on public.suly_user_facts
  for insert with check (auth.uid() = user_id);

drop policy if exists suly_user_facts_update_own on public.suly_user_facts;
create policy suly_user_facts_update_own on public.suly_user_facts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists suly_user_facts_delete_own on public.suly_user_facts;
create policy suly_user_facts_delete_own on public.suly_user_facts
  for delete using (auth.uid() = user_id);

revoke all on public.suly_user_facts from anon;
grant select, insert, update, delete on public.suly_user_facts to authenticated;

-- The agent's own long-term memories were readable but not removable.
drop policy if exists agent_memories_delete_own on public.agent_memories;
create policy agent_memories_delete_own on public.agent_memories
  for delete using (auth.uid() = user_id);

grant delete on public.agent_memories to authenticated;

commit;
