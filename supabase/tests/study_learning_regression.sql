-- Manual regression harness for the learning section («قسم التعلم») tables and their three RPCs.
-- Run only in a disposable/staging project or SQL transaction-capable test DB. The transaction is
-- rolled back; no material, question, answer or session row is retained.
-- set_config simulates the JWT claim the site's session carries, which is what auth.uid() reads.
-- This does NOT replace a real HTTP/JWT test: it proves the rows and the scoping, not the page.
begin;
select set_config('request.jwt.claim.role', 'service_role', true);

do $$
declare
  v_users uuid[];
  v_a uuid;
  v_b uuid;
  v_material uuid := gen_random_uuid();
  v_q1 uuid := gen_random_uuid();
  v_q2 uuid := gen_random_uuid();
  v_row record;
  v_detail jsonb;
  v_deleted boolean;
  v_count integer;
begin
  select array_agg(id order by created_at)
    into v_users
    from (select id, created_at from auth.users order by created_at limit 2) users;
  if coalesce(array_length(v_users, 1), 0) < 2 then
    raise exception 'Two existing auth users are required for isolation coverage';
  end if;
  v_a := v_users[1];
  v_b := v_users[2];

  insert into public.study_materials(id, user_id, title, source_name, lesson_count, lessons)
  values (
    v_material, v_a, 'مادة الاختبار', 'مذكرة', 2,
    jsonb_build_array(
      jsonb_build_object('position', 1, 'title', 'الأعداد', 'text', 'الأعداد اللي بنعد بيها.'),
      jsonb_build_object('position', 2, 'title', 'الجمع', 'text', 'جمع ١٠ + ١٠ = ٢٠.')
    )
  );

  insert into public.study_questions(id, material_id, user_id, lesson_position, lesson_title, position, prompt, expected, accepted, passage)
  values
    (v_q1, v_material, v_a, 2, 'الجمع', 1, '١٠ + ١٠ كام؟', '٢٠', '[]'::jsonb, 'جمع ١٠ + ١٠ = ٢٠.'),
    (v_q2, v_material, v_a, 2, 'الجمع', 2, 'الجمع معناه إيه؟', 'ضم عدد لعدد', '[]'::jsonb, 'جمع ١٠ + ١٠ = ٢٠.');

  insert into public.study_answers(question_id, material_id, user_id, answer, verdict, feedback)
  values (v_q1, v_material, v_a, '20', 'right', 'برافو! 👏');

  insert into public.study_sessions(user_id, material_id, current_question_id, asked_at, streak)
  values (v_a, v_material, v_q2, now(), 1);

  -- The owner sees the counts the bot sees: one right answer, one question still open.
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_a::text, true);

  select * into v_row from public.suly_study_materials_self() where material_id = v_material;
  if not found then
    raise exception 'the owner does not see their own material';
  end if;
  if v_row.questions_total <> 2 or v_row.answered_any <> 1 or v_row.answered_right <> 1 then
    raise exception 'counts are wrong: total %, answered %, right %', v_row.questions_total, v_row.answered_any, v_row.answered_right;
  end if;
  if v_row.next_lesson_position <> 2 or v_row.next_lesson_title <> 'الجمع' then
    raise exception 'the lesson he stopped at is wrong: % / %', v_row.next_lesson_position, v_row.next_lesson_title;
  end if;

  v_detail := public.suly_study_material_self(v_material);
  if v_detail is null then
    raise exception 'the owner cannot open their own material';
  end if;
  if v_detail ->> 'current_question_id' <> v_q2::text then
    raise exception 'the open question is not the one she asked: %', v_detail ->> 'current_question_id';
  end if;
  if (v_detail ->> 'streak')::integer <> 1 then
    raise exception 'the streak is wrong: %', v_detail ->> 'streak';
  end if;

  -- Somebody else's id is "not found" and deletes nothing.
  perform set_config('request.jwt.claim.sub', v_b::text, true);
  if public.suly_study_material_self(v_material) is not null then
    raise exception 'a second account can read the first account''s material';
  end if;
  if exists (select 1 from public.suly_study_materials_self() where material_id = v_material) then
    raise exception 'a second account sees the first account''s material in the list';
  end if;
  v_deleted := public.suly_study_delete_self(v_material);
  if v_deleted then
    raise exception 'a second account deleted the first account''s material';
  end if;

  -- No claim at all is refused, not answered with an empty list.
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.suly_study_materials_self();
    raise exception 'an unauthenticated call was answered instead of refused';
  exception
    when sqlstate '42501' then null;
  end;

  -- The owner deletes it, and everything under it goes with it.
  perform set_config('request.jwt.claim.sub', v_a::text, true);
  v_deleted := public.suly_study_delete_self(v_material);
  if not v_deleted then
    raise exception 'the owner could not delete their own material';
  end if;
  select count(*) into v_count from public.study_questions where material_id = v_material;
  if v_count <> 0 then
    raise exception '% questions survived the material', v_count;
  end if;
  select count(*) into v_count from public.study_answers where material_id = v_material;
  if v_count <> 0 then
    raise exception '% answers survived the material', v_count;
  end if;
  select count(*) into v_count from public.study_sessions where material_id = v_material;
  if v_count <> 0 then
    raise exception '% sessions survived the material', v_count;
  end if;

  raise notice 'study learning regression: all checks passed';
end $$;

rollback;
