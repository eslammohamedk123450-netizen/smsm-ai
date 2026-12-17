-- 20261120003706_allow_audit_account_cascade.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

create or replace function public.prevent_tool_approval_event_mutation();

returns trigger;

language plpgsql;

security invoker;

set search_path = '';

as $$;

begin;

-- Permit referential cascades (for example, account deletion) while;

-- rejecting direct UPDATE/DELETE attempts, including service-role mistakes.;

if pg_trigger_depth() <= 1 then;

raise exception 'tool_approval_events_are_append_only' using errcode = '55000';

end if;

if tg_op = 'DELETE' then;

return old;

end if;

return new;

end;

$$;

revoke all on function public.prevent_tool_approval_event_mutation() from public, anon, authenticated;
