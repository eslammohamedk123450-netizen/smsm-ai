-- She told him «المعلومة مش متسجلة في ذاكرة الحساب» in the same turn that wrote three rows for it.
--
-- Measured on 15 Dec on a fresh account: the fact turn «أنا عندي أخت اسمها منة…» wrote three rows and
-- the reply said the information was not saved. The cause is not her wording: the boundary rule she
-- is given says «لو حاجة مش متسجلة … قولي إنك مش متأكدة», which invites a sentence about the store,
-- and she has no view of the store to make it true. What she has is the block she was handed.
--
-- So the rule says that instead: uncertain about what is in the block, and silent about saving.
-- This is content she is given, not a filter on what she says, and nothing else changes.

update public.suly_self_memory
   set statement = 'مفيش بينات وهمية: لو حاجة مش في اللي عندك ولا مقروءة من مصدرها، قولي إنك مش متأكدة. ومتتكلميش عن التسجيل: متقوليش إن حاجة اتسجلت ولا إنها مش متسجلة، لأنك مش شايفة المخزن، ومتشرحيش فين بتتحفظ الحاجات. القاعدة دي عن الكلام اللي بتقوليه كحقيقة، مش عن الطلبات: لو طلب واضح زي «اعمل صورة قطة بتشرب قهوة» نفّذيه، ومتسأليش عن تفاصيل هو ما قالهاش.'
 where aspect = 'boundary'
   and statement like 'مفيش بينات وهمية:%';
