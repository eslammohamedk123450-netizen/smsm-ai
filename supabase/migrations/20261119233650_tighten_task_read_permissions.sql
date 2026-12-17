-- 20261119233650_tighten_task_read_permissions.sql
--
-- Reconstructed verbatim from supabase_migrations.schema_migrations on 17 Dec 2026: this version was
-- applied to the live database but its file is not in the tree, so a rebuild from the repo would not
-- reproduce it. The SQL below is the row's own statements, unchanged - not rewritten, not reordered.
-- Do not re-run it against the live database; it is already applied there.

-- Keep worker lease internals private while exposing task progress to owners.;

revoke select on public.tasks from authenticated;

grant select (;

id, user_id, title, request, status, plan, result, error_code, error_message,;

attempt_count, max_attempts, cancel_requested_at, started_at, completed_at,;

created_at, updated_at;

) on public.tasks to authenticated;

revoke select on public.task_steps from authenticated;

grant select (;

id, task_id, user_id, step_key, title, description, step_order, depends_on,;

status, input, output, error_code, error_message, attempt_count, max_attempts,;

started_at, completed_at, created_at, updated_at;

) on public.task_steps to authenticated;
