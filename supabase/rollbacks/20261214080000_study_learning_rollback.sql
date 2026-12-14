-- Rollback for 20261214060000_study_learning.sql.
--
-- Drops the three RPCs and the four tables the learning section owns. Nothing else reads them, so
-- nothing else has to be touched: the site's page goes back to "no materials" the moment the
-- functions are gone, and the `learning.*` skills start refusing with `learning_unavailable`.
--
-- The tables are dropped, not emptied: this is the rollback for a migration that created them, and
-- leaving empty tables behind would make a re-apply of the migration a no-op that looks applied.
-- Run inside a transaction if you want to look before it commits.
begin;

drop function if exists public.suly_study_delete_self(uuid);
drop function if exists public.suly_study_material_self(uuid);
drop function if exists public.suly_study_materials_self();

drop table if exists public.study_answers;
drop table if exists public.study_sessions;
drop table if exists public.study_questions;
drop table if exists public.study_materials;

commit;
