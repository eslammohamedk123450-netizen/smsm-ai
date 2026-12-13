-- Undo 20261213060000_skill_contributions.
--
-- Run by hand only. This file lives outside supabase/migrations on purpose: nothing globs it, so it
-- cannot execute on a push. It drops the table and the three functions that migration created, and
-- puts the source_kind check back to the two values it had.
--
-- The restore of the check fails - and the whole transaction rolls back with it - if any row already
-- carries source_kind = 'contribution'. That is the correct behaviour: the data has to go before the
-- rule that allowed it does.
begin;

drop function if exists public.suly_contribution_discard(uuid);
drop function if exists public.suly_contributions_community();
drop function if exists public.suly_contributions_mine();
drop function if exists public.skill_contributions_touch_updated_at();
drop table if exists public.skill_contributions;

do $$
begin
  if to_regclass('public.user_learned_skills') is null then
    raise notice 'user_learned_skills is missing; nothing to restore';
    return;
  end if;
  alter table public.user_learned_skills drop constraint if exists user_learned_skills_source_kind_check;
  alter table public.user_learned_skills add constraint user_learned_skills_source_kind_check
    check (source_kind in ('conversation', 'agent_task'));
end $$;

commit;
