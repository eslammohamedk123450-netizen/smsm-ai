-- A session row that can renew itself.
--
-- The row kept an access token with an hour's life and nothing else, so an hour after his last
-- message the token was dead: the bot minted a brand new session on his next message, and any test
-- harness that read the row died with "Invalid or expired user access token" (13 Dec, 19:43).
--
-- With the refresh token stored, an expired row is renewed with one auth call and the session
-- continues instead of being replaced.
alter table public.telegram_user_sessions
  add column if not exists refresh_token text;
