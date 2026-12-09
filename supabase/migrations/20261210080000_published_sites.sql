-- Pages published at a public address by the site family, served by the site-host function.
--
-- One row is one page. The bytes are the page as it will be served: sanitised before the row is
-- written, and served unchanged afterwards behind a locked content policy. Nothing but the service
-- role reads or writes this table, so it has row level security on and no policy at all: the public
-- host function reads it as the service role, and no client can see another person's page.
begin;

create table if not exists public.published_sites (
  slug text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default '',
  html text not null,
  bytes integer not null default 0,
  created_at timestamptz not null default now(),
  constraint published_sites_slug_shape check (slug ~ '^[^/?#\s]{1,68}$'),
  constraint published_sites_size check (bytes between 0 and 400000),
  constraint published_sites_bytes_match check (bytes = octet_length(html))
);

comment on table public.published_sites is
  'One row per page published at a public address. Written by the site.publish skill, read only by the site-host function (service role). Taking a row away takes the page down on the next request.';

create index if not exists published_sites_user_idx on public.published_sites (user_id);

alter table public.published_sites enable row level security;

-- No policies on purpose: the table is not readable or writable by any signed-in or anonymous
-- client, only by the service role inside the host function and the skill.
revoke all on public.published_sites from public;
revoke all on public.published_sites from anon, authenticated;

commit;
