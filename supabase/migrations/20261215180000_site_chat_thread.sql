-- One rule for "the account's conversation", and both doors read it here.
--
-- The Telegram door resolves a person's thread in three steps (handler.ts ensureConversation): the
-- pointer in telegram_chats wins if the chat already has a conversation, then the account's own
-- conversation (store.ts findAccountConversation), then a new one.
--
-- The site chat door must not carry its own version of that, because two rules over the same table
-- put the site and the bot in different threads without anything erroring. So all three steps live in
-- suly_account_conversation, which is security definer precisely so it can read telegram_chats, and
-- both doors call it. The site reaches it only through suly_site_chat_thread, which runs as the owner
-- and takes the person from the session.
--
-- This function reads telegram_chats and never writes it. The Telegram lane owns that pointer.
--
-- One difference from the bot, stated so it is not mistaken for an accident: the bot joins the row for
-- the chat it is serving (telegram_chats.telegram_chat_id = this chat), while this function joins the
-- account's most recently updated row. For an account with one linked chat they are the same row; they
-- differ only for an account with two linked chats, and then the site opens the chat he actually uses.
create or replace function public.suly_account_conversation(p_user_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
begin
  -- 1. The thread he is already in wins. Switching him into another conversation would show him a
  -- history he did not write here, and would leave the pointer describing a thread nothing writes to.
  select tc.conversation_id into v_id
    from public.telegram_chats tc
    join public.suly_conversations c on c.id = tc.conversation_id
   where c.user_id = p_user_id
   order by tc.updated_at desc nulls last
   limit 1;

  if v_id is not null then
    return v_id;
  end if;

  -- 2. Otherwise the account's conversation: the newest real row, with no depth limit. A window here
  -- would be blindable - fifty harness conversations above the newest real one would answer null, and
  -- the bot would then create a conversation the rule would never have chosen. A NULL title means "no
  -- harness in the title" and stays adoptable, which is what the TypeScript does with String(null).
  select c.id into v_id
    from public.suly_conversations c
   where c.user_id = p_user_id
     and coalesce(c.is_test, false) = false
     and coalesce(lower(c.title), '') not like '%harness%'
   order by c.created_at desc
   limit 1;

  return v_id;
end;
$$;

-- service_role only: with this granted to authenticated, any signed-in person could pass any uuid and
-- read back that account's conversation id with RLS bypassed. The site never calls it directly.
revoke all on function public.suly_account_conversation(uuid) from public;
revoke all on function public.suly_account_conversation(uuid) from authenticated;
grant execute on function public.suly_account_conversation(uuid) to service_role;

comment on function public.suly_account_conversation(uuid) is
  'The account''s conversation, in the bot''s own order: the telegram_chats pointer, then the newest real row (no window) skipping is_test and harness titles, NULL title kept.';

create or replace function public.suly_site_chat_thread()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  v_id := public.suly_account_conversation(v_user);

  -- Only an account with no conversation at all gets a new one.
  if v_id is null then
    insert into public.suly_conversations (user_id, title)
    values (v_user, 'محادثة سولينا')
    returning id into v_id;
  end if;

  return jsonb_build_object('conversation_id', v_id);
end;
$$;

revoke all on function public.suly_site_chat_thread() from public;
grant execute on function public.suly_site_chat_thread() to authenticated;

comment on function public.suly_site_chat_thread() is
  'The conversation the site chat writes into, resolved from the session by the same three steps as the Telegram door.';
