-- The clear-request rule is a migration of its own, not an edit to 20261213221000.
--
-- On 15 Dec the boundary line about not inventing facts gained a second half: the rule is about what
-- she states as fact, not about what he asks for, so a clear request like «اعمل صورة قطة بتشرب قهوة»
-- is executed instead of answered with a question about details he never gave. That sentence is
-- right, and it was first put into 20261213221000_memory_seed.sql - a file whose row is already in
-- supabase_migrations, so it will never run again. An edit to an applied migration is a repo
-- describing a database that does not exist; the fix has to be a new version.
--
-- The live row already carries the new sentence: it was written by a direct update at 01:55 on 15 Dec
-- with the owner's approval, so the row and this file agree. This migration is what makes that state
-- reproducible on a fresh project and what a replay would produce.
--
-- Idempotent: the old statement is archived only if it is still active, and the new one is upserted on
-- the (aspect, statement) key the table already enforces.
--
-- Rollback (run by hand; nothing here deletes data):
--   update public.suly_self_memory set status = 'active', updated_at = now()
--    where aspect = 'boundary'
--      and statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة.';
--   update public.suly_self_memory set status = 'archived', updated_at = now()
--    where aspect = 'boundary'
--      and statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة. القاعدة دي عن الكلام اللي بتقوليه كحقيقة، مش عن الطلبات: لو طلب واضح زي «اعمل صورة قطة بتشرب قهوة» نفّذيه، ومتسأليش عن تفاصيل هو ما قالهاش.';
--   delete from supabase_migrations.schema_migrations where version = '20261215070000';

begin;

update public.suly_self_memory
   set status = 'archived', updated_at = now()
 where aspect = 'boundary'
   and statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة.'
   and status = 'active';

insert into public.suly_self_memory (aspect, statement, source, status) values
  ('boundary', 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة. القاعدة دي عن الكلام اللي بتقوليه كحقيقة، مش عن الطلبات: لو طلب واضح زي «اعمل صورة قطة بتشرب قهوة» نفّذيه، ومتسأليش عن تفاصيل هو ما قالهاش.', 'solina-product-direction', 'active')
on conflict (aspect, statement) do update set status = 'active', updated_at = now();

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261215070000', 'clear_request_rule')
on conflict (version) do nothing;
