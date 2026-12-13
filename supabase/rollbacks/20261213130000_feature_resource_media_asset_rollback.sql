-- Rollback for 20261213130000_feature_resource_media_asset.
-- Restoring NOT NULL on url is only safe when every row has one, so this refuses rather than
-- inventing a url for a row that was created as a media-only resource.
begin;

drop index if exists public.suly_feature_resources_media_asset_uidx;

alter table public.suly_feature_resources drop column if exists media_asset_id;

do $rb$
declare v_missing integer;
begin
  select count(*) into v_missing from public.suly_feature_resources where url is null;
  if v_missing > 0 then
    raise exception 'cannot restore NOT NULL on suly_feature_resources.url: % row(s) have no url', v_missing;
  end if;
end;
$rb$;

alter table public.suly_feature_resources alter column url set not null;

delete from supabase_migrations.schema_migrations where version = '20261213130000';

commit;
