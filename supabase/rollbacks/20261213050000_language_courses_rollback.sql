-- Undo 20261213050000_language_courses.
--
-- Run by hand only. This file sits outside supabase/migrations so nothing globs it. It drops the four
-- functions and the two tables that migration created. Both tables were new, so nothing that existed
-- before it is touched - but course_lessons rows cascade from language_courses, so the drop takes
-- the lessons with the courses.
begin;

drop function if exists public.suly_course_delete_self(uuid);
drop function if exists public.suly_course_complete_self(uuid, integer);
drop function if exists public.suly_course_self(uuid);
drop function if exists public.suly_courses_self();

drop table if exists public.course_lessons;
drop table if exists public.language_courses;

commit;
