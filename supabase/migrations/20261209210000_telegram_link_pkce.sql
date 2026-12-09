-- The linking sign-in is a PKCE flow now, and the verifier has to survive the
-- round trip through Google. It is stored against the link request and read
-- only by the webhook when it exchanges the code, so it never reaches a browser.

alter table public.telegram_link_requests
  add column if not exists code_verifier text;

comment on column public.telegram_link_requests.code_verifier is
  'PKCE code verifier for the sign-in this link started. Service-side only; never sent to a browser.';
