-- The owner's number: «خليها حد أقصى 10 دعوات... ليكي 10 دعوات».
--
-- 20261213030000 seeded `invite_settings.default_grant` at 3 and is already applied, so the value
-- moves here instead of being rewritten in an applied migration: a fresh environment replays both
-- and ends at 10, and the live project ends at 10 by running this one.
--
-- He raised it from 5 to 10 minutes after saying five. That is his call and not a mistake to
-- reconcile, so this file carries the number he last said.
--
-- This is the only row that decides how many invites a newly admitted member may hand out. Setting
-- it to 0 still stops the tree growing without touching code.

begin;

update public.invite_settings
   set default_grant = 10,
       updated_at = now()
 where id = true;

commit;
