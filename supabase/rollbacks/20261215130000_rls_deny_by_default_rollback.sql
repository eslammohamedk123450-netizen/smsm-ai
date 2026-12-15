-- Rollback for 20261215130000_rls_deny_by_default.
--
-- Turning RLS back off is the only way to undo stage 1 exactly. It should only be used if the
-- migration breaks something, because the state it restores is the one this work exists to remove.
--
-- If a table here later gets a policy, dropping RLS is not a rollback any more - it is an outage of
-- the isolation guarantee. Read the policies before running this.

begin;

alter table public.cloudinary_integration_settings        disable row level security;
alter table public.composio_integration_settings          disable row level security;
alter table public.github_app                             disable row level security;
alter table public.github_connect_states                  disable row level security;
alter table public.github_connections                     disable row level security;
alter table public.invite_code_state_attempts             disable row level security;
alter table public.suly_admins                            disable row level security;
alter table public.suly_connector_failures                disable row level security;
alter table public.suly_daily_credit_grants               disable row level security;
alter table public.suly_key_allowance                     disable row level security;
alter table public.suly_media_model_capability_evidence   disable row level security;
alter table public.suly_model_score                       disable row level security;
alter table public.suly_order_decision                    disable row level security;
alter table public.suly_profiles                          disable row level security;
alter table public.supabase_connections                   disable row level security;
alter table public.supabase_oauth_app                     disable row level security;
alter table public.supabase_oauth_states                  disable row level security;
alter table public.tavily_integration_settings            disable row level security;

commit;
