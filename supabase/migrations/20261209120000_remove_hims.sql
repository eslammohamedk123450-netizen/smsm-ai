-- Remove the HIMS feature from the database.
--
-- The feature was registered as a data row in the generic feature registry, so
-- deleting the row cascades its activation codes, activations and resource
-- links. The two profile columns it mapped to are dropped as well; no code
-- reads them any more.
--
-- Left for review, not touched here:
--   * media assets whose feature_key is 'hims' (the files stay in storage)
--   * the 'hims' value inside check-constraint lists for media and friction
--     telemetry
--   * public.suly_my_feature_resources(integer, integer): a generic
--     "resources for the current user" reader that only the HIMS screen called.
--     It is not HIMS-named, so dropping it is a separate decision.

begin;

delete from public.suly_feature_flags where feature_key = 'hims';

alter table public.suly_profiles drop column if exists hims_activated;
alter table public.suly_profiles drop column if exists hims_activated_at;

commit;
