-- Rollback for 20261215180000_site_chat_thread.
-- Dropping these leaves the site chat working through its own fallback (the person's newest
-- conversation by the same rule, and a new one only when they have none), and the Telegram door on
-- its own query. Nothing is dropped from the data itself, and telegram_chats is untouched either way.
drop function if exists public.suly_site_chat_thread();
drop function if exists public.suly_account_conversation(uuid);
