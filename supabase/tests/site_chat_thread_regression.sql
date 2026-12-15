-- The site chat door and the Telegram door must resolve the same conversation.
--
-- Four properties, each of which was a way the two could have disagreed silently:
--   1. a conversation with no title is adoptable (NULL is not "contains harness")
--   2. test rows cannot blind the rule: fifty harness conversations above the newest real one still
--      resolve to the real one
--   3. the telegram_chats pointer wins, the site door opens that same thread, and nothing here writes
--      telegram_chats
--   4. the shared rule is not executable by a signed-in person: only the door is
begin;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_harness uuid;
  v_untitled uuid;
  v_got uuid;
begin
  insert into auth.users (id) values (v_user) on conflict (id) do nothing;

  insert into public.suly_conversations (user_id, title, created_at)
  values (v_user, 'harness fixture', now() - interval '2 hours')
  returning id into v_harness;

  insert into public.suly_conversations (user_id, title, created_at)
  values (v_user, null, now() - interval '1 hour')
  returning id into v_untitled;

  v_got := public.suly_account_conversation(v_user);
  if v_got is distinct from v_untitled then
    raise exception 'a conversation with no title must be adoptable: expected %, got %', v_untitled, v_got;
  end if;
end;
$$;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_real uuid;
  v_got uuid;
  i int;
begin
  insert into auth.users (id) values (v_user) on conflict (id) do nothing;

  insert into public.suly_conversations (user_id, title, created_at)
  values (v_user, 'real conversation', now() - interval '10 days')
  returning id into v_real;

  -- Fifty test rows above the real one. A depth limit here would answer null, and the bot would then
  -- create a conversation the rule would never have chosen.
  for i in 1..50 loop
    insert into public.suly_conversations (user_id, title, is_test, created_at)
    values (v_user, 'harness ' || i, true, now() - interval '1 hour' + (i || ' seconds')::interval);
  end loop;

  v_got := public.suly_account_conversation(v_user);
  if v_got is distinct from v_real then
    raise exception 'fifty test rows must not hide the real conversation: expected %, got %', v_real, v_got;
  end if;
end;
$$;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_newest uuid;
  v_pointer uuid;
  v_before bigint;
  v_after bigint;
  v_got uuid;
begin
  insert into auth.users (id) values (v_user) on conflict (id) do nothing;

  insert into public.suly_conversations (user_id, title, created_at)
  values (v_user, 'older, pointed at', now() - interval '3 hours')
  returning id into v_pointer;

  insert into public.suly_conversations (user_id, title, created_at)
  values (v_user, 'newer, not pointed at', now() - interval '1 hour')
  returning id into v_newest;

  insert into public.telegram_chats (telegram_chat_id, telegram_user_id, conversation_id, updated_at)
  values ((floor(random() * 100000000))::bigint, (floor(random() * 100000000))::bigint, v_pointer, now())
  on conflict (telegram_chat_id) do update set conversation_id = excluded.conversation_id;

  -- As the owner: the shared rule itself must pick the pointer.
  v_got := public.suly_account_conversation(v_user);
  if v_got is distinct from v_pointer then
    raise exception 'the pointer must win over the newest row: expected %, got %', v_pointer, v_got;
  end if;

  select count(*) into v_before from public.telegram_chats;

  -- As a signed-in person: only the door is executable, and it must open the same thread.
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  execute 'set local role authenticated';

  v_got := (public.suly_site_chat_thread() ->> 'conversation_id')::uuid;
  if v_got is distinct from v_pointer then
    raise exception 'the site door must open the pointer''s thread: expected %, got %', v_pointer, v_got;
  end if;

  execute 'reset role';
  select count(*) into v_after from public.telegram_chats;
  if v_after <> v_before then
    raise exception 'the site door must not write telegram_chats: % rows before, % after', v_before, v_after;
  end if;
end;
$$;

do $$
declare
  v_shared regprocedure := 'public.suly_account_conversation(uuid)'::regprocedure;
  v_door regprocedure := 'public.suly_site_chat_thread()'::regprocedure;
begin
  if has_function_privilege('anon', v_shared, 'EXECUTE') then
    raise exception 'anon must not execute the shared rule';
  end if;
  if has_function_privilege('authenticated', v_shared, 'EXECUTE') then
    raise exception 'authenticated must not execute the shared rule: it would be an oracle over any account id';
  end if;
  if not has_function_privilege('service_role', v_shared, 'EXECUTE') then
    raise exception 'service_role must execute the shared rule';
  end if;
  if has_function_privilege('anon', v_door, 'EXECUTE') then
    raise exception 'anon must not execute the site door';
  end if;
  if not has_function_privilege('authenticated', v_door, 'EXECUTE') then
    raise exception 'authenticated must execute the site door';
  end if;
end;
$$;

rollback;
