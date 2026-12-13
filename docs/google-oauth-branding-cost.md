# تكلفة إن كل خدمة جوجل تظهر باسم Solina

مكتوب يوم 2026-12-13 عشان القرار يبقى قراره هو، مش قرارنا. الأرقام والتصنيفات من صفحات جوجل نفسها.

| الخدمة | اللي بنطلبه من جوجل | نوع الصلاحية | التحقق المطلوب |
| --- | --- | --- | --- |
| جيميل — نقرأ الميل | `gmail.readonly` | مقيّدة (restricted) | تحقق العلامة + مراجعة الصلاحيات + تقييم أمني سنوي (CASA) |
| جيميل — نبعت ميل | `gmail.send` | حساسة (sensitive) | تحقق العلامة + مراجعة، من غير تقييم أمني |
| درايف — نقرأ كل الملفات | `drive.readonly` | مقيّدة (restricted) | زي قراءة الجيميل: مراجعة + CASA |
| درايف — الملفات اللي هو يختارها | `drive.file` | غير حساسة | تحقق العلامة بس |
| كالندر — نقرأ ونضيف ونعدّل | `calendar.events` | حساسة (sensitive) | تحقق العلامة + مراجعة |

- تحقق العلامة بياخد ٢-٣ يوم عمل، والمراجعة بعده، والتقييم الأمني ممكن ياخد أسابيع.
- لحد ما يتم، التطبيق بيفضل في وضع الاختبار: تحذير «تطبيق غير متحقق» وسقف على عدد المستخدمين.
- أي حد مربوط دلوقتي هيعيد الربط مرة واحدة بعد التحويل.
- النهاردة كومبوزيو شايلة التحقق ده كله عننا، ومش بنشيل منه حاجة.

## إيه اللي بيتغير في الكود

الشغل عندنا مش كبير: عميل OAuth في مشروعنا على Google Cloud، الـ redirect بتاعه
`https://backend.composio.dev/api/v3/toolkits/auth/callback`، وبعده auth config في كومبوزيو نوعه
`use_custom_auth` بالـ client id والسر. وفيه تغيير في الكود، لأن `getOrCreateManagedAuthConfig`
بيقبل بس الإعدادات اللي `is_composio_managed === true`، فكان هيتجاهل الإعداد بتاعنا.

## المصادر

- Gmail scopes, with `gmail.readonly` in the restricted table and `gmail.send` in the sensitive one:
  https://developers.google.com/workspace/gmail/api/auth/scopes
- Drive scopes, with `drive.file` non-sensitive and `drive.readonly` restricted:
  https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Google's verification and annual security assessment for restricted scopes:
  https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Composio's managed-versus-custom auth:
  https://docs.composio.dev/docs/authentication/custom-app-vs-managed-app

One line is not read off a Google page: Google's Calendar page lists `calendar.events` without
printing its tier. The Cloud Console shows the category as soon as the scope is added, so that line
gets confirmed there rather than here.

## الحالة

- **GitHub:** بنعملها بأبليكيشين بتاعنا. مفيش مراجعة من حد.
- **جوجل:** بتفضل على كومبوزيو دلوقتي. بنرجع لها بعدين.
