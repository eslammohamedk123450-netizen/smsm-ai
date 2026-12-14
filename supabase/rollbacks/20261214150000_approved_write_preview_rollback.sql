-- Rollback for 20261214150000_approved_write_preview.
--
-- The column holds the record of what an approval card showed; dropping it returns the function to
-- the behaviour before the comparison existed, so this rollback belongs with a deploy of ai-router
-- v337 (bundle sha256 5f3eb9c494ac6d96) or earlier, not on its own.
alter table public.suly_ai_requests
  drop column if exists approved_write_preview;
