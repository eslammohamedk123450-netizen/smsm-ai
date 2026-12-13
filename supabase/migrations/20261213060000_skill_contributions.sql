-- Contributions: a person pastes a link to a GitHub repo, a folder, or one skill file, and the
-- playbook inside it becomes a skill in this product.
--
-- The row is the record a person reads: the link, the commit it was read at, the draft, the proof,
-- and the state. Three things are deliberate:
--
--   1. A contribution row is written by the contributions function only (service role). A person
--      reads his own rows, deletes them, and sees everyone's proven ones through one narrow
--      function that never returns a user id.
--   2. A contributed skill becomes a learned skill only after its proof passed. The learned skill
--      row is created as `pending` (which retrieval never reads) and flipped to `active` by the
--      proof. A playbook that did not pass has no learned skill row at all.
--   3. `state` is the lifecycle a person sees: drafted (fetched and validated, not proven),
--      proven (its test ran and passed), failed (its test ran and failed, with the reason).
--
-- Idempotent on purpose. Every create is guarded, every constraint this file adds is dropped and
-- re-added by name inside a block, and the policies are dropped before they are created, so a
-- rerun heals an older definition of the same file instead of failing on it.

begin;

-- A contributed skill is a learned skill with a different source. The lifecycle is unchanged.
-- The check is dropped and re-added by name: an older definition that allowed only the two original
-- sources would refuse every contribution row, and that failure would land on a live project.
do $$
begin
  if to_regclass('public.user_learned_skills') is null then
    raise notice 'user_learned_skills is missing; skipping the source_kind check';
    return;
  end if;
  alter table public.user_learned_skills drop constraint if exists user_learned_skills_source_kind_check;
  alter table public.user_learned_skills add constraint user_learned_skills_source_kind_check
    check (source_kind in ('conversation', 'agent_task', 'contribution'));
end $$;

create table if not exists public.skill_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null,
  when_to_use text not null default '',
  trigger_example text not null default '',
  steps jsonb not null default '[]'::jsonb,
  tools text[] not null default '{}'::text[],
  source_kind text not null default 'file',
  source_url text not null default '',
  source_ref text not null default '',
  source_path text not null default '',
  source_sha text not null default '',
  content_hash text not null default '',
  bytes integer not null default 0,
  state text not null default 'drafted',
  refusal_code text,
  refusal_detail text,
  proof jsonb,
  learned_skill_id uuid references public.user_learned_skills(id) on delete set null,
  visibility text not null default 'community',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The values below are the ones the contributions function writes. Each is dropped and re-added by
-- name so that a rerun replaces an older definition instead of leaving a constraint that refuses a
-- value the code legitimately writes.
do $$
begin
  alter table public.skill_contributions drop constraint if exists skill_contributions_name_check;
  alter table public.skill_contributions add constraint skill_contributions_name_check
    check (char_length(btrim(name)) between 3 and 120);

  alter table public.skill_contributions drop constraint if exists skill_contributions_description_check;
  alter table public.skill_contributions add constraint skill_contributions_description_check
    check (char_length(btrim(description)) between 10 and 1200);

  -- source_kind: the three shapes a pasted link can be. The function writes link.kind, which is one
  -- of these three and nothing else.
  alter table public.skill_contributions drop constraint if exists skill_contributions_source_kind_check;
  alter table public.skill_contributions add constraint skill_contributions_source_kind_check
    check (source_kind in ('repo', 'folder', 'file'));

  -- state: drafted (stored, not proven), proven (proof passed), failed (proof ran and failed).
  alter table public.skill_contributions drop constraint if exists skill_contributions_state_check;
  alter table public.skill_contributions add constraint skill_contributions_state_check
    check (state in ('drafted', 'proven', 'failed'));

  -- visibility: community is the default the page states out loud; private is the opt-out.
  alter table public.skill_contributions drop constraint if exists skill_contributions_visibility_check;
  alter table public.skill_contributions add constraint skill_contributions_visibility_check
    check (visibility in ('private', 'community'));

  -- content_hash: empty until a draft is stored, then the sha256 the fetcher computed (lowercase).
  alter table public.skill_contributions drop constraint if exists skill_contributions_content_hash_check;
  alter table public.skill_contributions add constraint skill_contributions_content_hash_check
    check (content_hash = '' or content_hash ~ '^[a-f0-9]{64}$');

  alter table public.skill_contributions drop constraint if exists skill_contributions_bytes_check;
  alter table public.skill_contributions add constraint skill_contributions_bytes_check
    check (bytes >= 0);
end $$;

-- One row per person per file: pasting the same file twice is the same contribution, not two.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'skill_contributions_user_id_content_hash_key'
       and conrelid = 'public.skill_contributions'::regclass
  ) then
    alter table public.skill_contributions
      add constraint skill_contributions_user_id_content_hash_key unique (user_id, content_hash);
  end if;
end $$;

create index if not exists skill_contributions_owner_idx
  on public.skill_contributions (user_id, created_at desc);

create index if not exists skill_contributions_community_idx
  on public.skill_contributions (state, visibility, created_at desc);

alter table public.skill_contributions enable row level security;

drop policy if exists skill_contributions_owner_select on public.skill_contributions;
create policy skill_contributions_owner_select
  on public.skill_contributions for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists skill_contributions_owner_delete on public.skill_contributions;
create policy skill_contributions_owner_delete
  on public.skill_contributions for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.skill_contributions from anon, authenticated;
grant select, delete on table public.skill_contributions to authenticated;
grant all on table public.skill_contributions to service_role;

create or replace function public.skill_contributions_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists skill_contributions_touch_updated_at on public.skill_contributions;
create trigger skill_contributions_touch_updated_at
before update on public.skill_contributions
for each row execute function public.skill_contributions_touch_updated_at();

revoke all on function public.skill_contributions_touch_updated_at() from public, anon, authenticated;

-- My contributions: the link, what was found, and what the proof decided. Never anyone else's.
create or replace function public.suly_contributions_mine()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_rows jsonb;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb) into v_rows
    from (
      select jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'description', c.description,
        'when_to_use', c.when_to_use,
        'trigger_example', c.trigger_example,
        'steps', c.steps,
        'tools', c.tools,
        'source_kind', c.source_kind,
        'source_url', c.source_url,
        'source_ref', c.source_ref,
        'source_path', c.source_path,
        'state', c.state,
        'refusal_code', c.refusal_code,
        'refusal_detail', c.refusal_detail,
        'proof', c.proof,
        'created_at', c.created_at
      ) as item
      from public.skill_contributions c
      where c.user_id = v_user
      limit 100
    ) q;
  return v_rows;
end;
$$;

revoke all on function public.suly_contributions_mine() from public;
grant execute on function public.suly_contributions_mine() to authenticated, service_role;

-- Everyone's proven contributions, with the name the contributor chose. No user id, no email,
-- no draft, no failure: a failed test is between the person and the product.
create or replace function public.suly_contributions_community()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb) into v_rows
    from (
      select jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'description', c.description,
        'when_to_use', c.when_to_use,
        'steps', c.steps,
        'tools', c.tools,
        'source_url', c.source_url,
        'source_path', c.source_path,
        'contributor', coalesce(nullif(btrim(p.full_name), ''), 'حد من سولينا'),
        'created_at', c.created_at
      ) as item
      from public.skill_contributions c
      left join public.suly_profiles p on p.id = c.user_id
      where c.state = 'proven' and c.visibility = 'community'
      order by c.created_at desc
      limit 60
    ) q;
  return v_rows;
end;
$$;

revoke all on function public.suly_contributions_community() from public;
grant execute on function public.suly_contributions_community() to authenticated, service_role;

-- Deleting my contribution takes its skill out of my turns too. A proven skill is archived rather
-- than deleted, so a turn already holding its id cannot resurrect it.
create or replace function public.suly_contribution_discard(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_skill uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select learned_skill_id into v_skill
    from public.skill_contributions
   where id = p_id and user_id = v_user;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_skill is not null then
    update public.user_learned_skills set status = 'archived' where id = v_skill and user_id = v_user;
  end if;
  delete from public.skill_contributions where id = p_id and user_id = v_user;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.suly_contribution_discard(uuid) from public;
grant execute on function public.suly_contribution_discard(uuid) to authenticated, service_role;

commit;
