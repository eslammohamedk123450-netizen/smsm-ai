-- What a draft held, recorded when the turn that wrote it finished.
--
-- The card that asks before a send shows the message that will actually leave: recipient, subject,
-- body. It cannot read that from Gmail at tap-prompt time, because a send with no approval must not
-- reach the provider at all - that is the property the wiring test asserts, and it is the property
-- that makes an unapproved request cost nothing and tell the truth when the connection is down.
-- So the draft is recorded here when it is created, and the card is built from this row.

create table if not exists public.mail_drafts (
  draft_id text primary key,
  user_id uuid not null,
  kind text not null check (kind in ('reply', 'new')),
  thread_id text,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  subject text not null default '',
  body text not null default '',
  created_at timestamptz not null default now()
);

alter table public.mail_drafts enable row level security;

drop policy if exists mail_drafts_service_only on public.mail_drafts;
create policy mail_drafts_service_only on public.mail_drafts
  for all using (coalesce(auth.role(), '') = 'service_role')
  with check (coalesce(auth.role(), '') = 'service_role');
