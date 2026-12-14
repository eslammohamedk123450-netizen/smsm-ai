-- Undo 20261214050000_company_prices.sql. Dropping the table loses the settled prices, which is the
-- whole point of it - export first if any row matters.
drop table if exists public.company_prices;
delete from supabase_migrations.schema_migrations where version = '20261214050000';
