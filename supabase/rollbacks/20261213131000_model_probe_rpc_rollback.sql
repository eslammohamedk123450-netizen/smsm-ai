-- Rollback for 20261213131000_model_probe_rpc.
begin;

drop function if exists public.suly_record_model_probe(integer,integer,text,text,text,text,integer,text,text);
drop function if exists public.suly_service_get_model_health_check_token();

alter table public.ai_router_settings
  drop column if exists probe_interval_minutes,
  drop column if exists restricted_probe_interval_minutes;

delete from supabase_migrations.schema_migrations where version = '20261213131000';

commit;
