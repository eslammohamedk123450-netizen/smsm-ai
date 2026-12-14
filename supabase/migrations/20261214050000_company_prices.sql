-- The price a company settled for a thing, so it is asked for once and never again.
--
-- On 14 Dec his campaign asked for a final price and nobody in the company owned one: each desk
-- invented its own (marketing 270, sales 450) and the reviewer refused the order, correctly. The fix
-- is not a better guess, it is a place to keep the answer: the manager settles a number with him, and
-- that number is stored here keyed by the thing it prices.
create table if not exists public.company_prices (
  company_id uuid not null references public.companies (id) on delete cascade,
  subject text not null,
  price_egp numeric not null check (price_egp > 0),
  source text not null default 'manager',
  set_at timestamptz not null default now(),
  primary key (company_id, subject)
);

comment on table public.company_prices is
  'One settled price per thing, per company. Written when the manager settles a number; read before a desk starts so the same price is never asked for twice.';

alter table public.company_prices enable row level security;
revoke all on public.company_prices from public, anon, authenticated;
grant all on public.company_prices to service_role;

insert into supabase_migrations.schema_migrations (version, name, created_by)
values ('20261214050000', 'company_prices', 'deploy-lane')
on conflict (version) do nothing;
