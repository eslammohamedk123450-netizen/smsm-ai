-- Rollback for 20261215070000_clear_request_rule_is_a_migration.
--
-- The migration leaves one active boundary row carrying the bounded sentence: on a fresh project by
-- rewriting the seed's row in place, on the live project by matching the row the approved 01:55 update
-- had already written. Undoing it means putting the unbounded sentence back in that row, in place, so
-- there is exactly one active rule before and after - never two, and never none.
--
-- It rewrites text, it does not delete rows, and it does not touch 20261213221000: that migration
-- stays applied and the sentence it seeded is the row this restores.
--
-- Run by hand in the apply window if the change has to be undone.

begin;

update public.suly_self_memory
   set statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة.',
       updated_at = now()
 where aspect = 'boundary'
   and statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة. القاعدة دي عن الكلام اللي بتقوليه كحقيقة، مش عن الطلبات: لو طلب واضح زي «اعمل صورة قطة بتشرب قهوة» نفّذيه، ومتسأليش عن تفاصيل هو ما قالهاش.'
   and not exists (
     select 1 from public.suly_self_memory s2
      where s2.aspect = 'boundary'
        and s2.statement = 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة.'
   );

commit;

delete from supabase_migrations.schema_migrations where version = '20261215070000';
