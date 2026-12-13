-- A feature resource may point at a private media asset instead of a public URL.
--
-- 024_cloudinary_private_resources_and_retire_r2.sql declared this column and was never applied to
-- this database (the ledger has no row for 024). This file carries only the column, the index and
-- the nullability change the column needs, not the rest of that migration.
--
-- _shared/feature_flags.ts selects media_asset_id in an explicit column list and throws on error,
-- so without this column every call down getFeatureContext that reaches the resources query fails
-- with 42703 instead of returning resources.
begin;

alter table public.suly_feature_resources alter column url drop not null;

alter table public.suly_feature_resources
  add column if not exists media_asset_id uuid
  references public.global_media_assets(id) on delete set null;

create unique index if not exists suly_feature_resources_media_asset_uidx
  on public.suly_feature_resources (feature_key, media_asset_id)
  where media_asset_id is not null;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213130000', 'feature_resource_media_asset')
on conflict (version) do nothing;

commit;
