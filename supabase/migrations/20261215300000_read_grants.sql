-- A policy without a grant is invisible: RLS filters rows, the grant is what lets the role read the
-- table at all. Measured tonight with the account's own token: suly_messages 200, suly_conversations
-- 200, suly_direct_steps 403 permission denied, suly_direct_resume 403. The tables existed and the
-- policies were right; the privilege was missing, and every function kept working, so it looked green
-- in the logs and empty on the screen.
--
-- The rule here is grant plus owner-only policy, never a grant alone:
--   * suly_direct_steps and suly_direct_resume already carry their owner-read policy, so they take the
--     select grant as they are.
--   * reference_documents, reference_document_parts and document_summaries have RLS ON and NO policy
--     at all. A select grant alone would return zero rows - safe but useless - so the owner-only
--     policies are written here in the same migration as the grant.
--
-- Note for whoever maintains the suite: reference_document_parts has no user_id column, only
-- document_id, so the generic user_isolation_regression.sql cannot see it (it only knows tables with a
-- user_id). Its isolation is covered ONLY by supabase/tests/reference_documents_regression.sql. If that
-- file is ever dropped from the suite, another account's parts go unchecked.

grant select on table public.suly_direct_steps to authenticated;
grant select on table public.suly_direct_resume to authenticated;

grant select on table public.reference_documents to authenticated;
grant select on table public.reference_document_parts to authenticated;
grant select on table public.document_summaries to authenticated;

drop policy if exists reference_documents_owner_read on public.reference_documents;
create policy reference_documents_owner_read on public.reference_documents
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists reference_document_parts_owner_read on public.reference_document_parts;
create policy reference_document_parts_owner_read on public.reference_document_parts
  for select to authenticated
  using (
    exists (
      select 1 from public.reference_documents d
      where d.id = reference_document_parts.document_id
        and d.user_id = auth.uid()
    )
  );

drop policy if exists document_summaries_owner_read on public.document_summaries;
create policy document_summaries_owner_read on public.document_summaries
  for select to authenticated
  using (user_id = auth.uid());

-- Rollback: drop the three policies, then revoke select on all five tables from authenticated.
