-- A reminder is not a task.
--
-- Measured on 16 Dec: «بعد ٤ دقايق قوليلي أتصل بأمي» created a task titled «أتصل بأمي», and its run
-- handed the brief to the agent, which tried to make the call and failed because there is no calling
-- tool. He asked to be reminded to call, not to have her call. The row needs to say which it is, so
-- the dispatcher can deliver a reminder's title instead of executing it.
--
-- Default 'task' so every row that exists keeps behaving exactly as it does now.
alter table public.user_tasks
  add column if not exists kind text not null default 'task';
alter table public.user_tasks
  drop constraint if exists user_tasks_kind_check;
alter table public.user_tasks
  add constraint user_tasks_kind_check check (kind in ('task', 'reminder'));
