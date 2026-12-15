# client/

ستة ملفات من التطبيق القديم، محفوظة لأن الشغل الجاي محتاجها. التطبيق نفسه اتشال من المستودع، والملفات دي منسوخة زي ما هي من `apps/mobile` عند الكوميت `00351a6c`، من غير أي تعديل.

**مش مبنية هنا.** مفيش build ولا typecheck بيشتغل على المجلد ده، ومفيش حاجة في الموقع بتقراه. دي مراجع للشغل اللي جاي، وكل ملف لسه فيه الـ imports بتاعته من التطبيق (زي `expo-crypto` و`config/env` و`lib/supabase/client`)، ودي مش موجودة هنا. اللي هينقلهم لعميل جديد لازم يستبدلها.

## الملفات

| الملف | أصله | وظيفته |
| --- | --- | --- |
| `chat-service.ts` | `src/features/chat/chat-service.ts` | إرسال الطلب لمحرّك الرد واستقبال الرد على هيئة أحداث. فيه إعادة المحاولة، وتجهيز تاريخ المحادثة، وتحميل المرفقات. |
| `sse-transport.ts` | `src/lib/network/sse-transport.ts` | نقل الأحداث من السيرفر للعميل، وترجمة كود الفشل لجملة مصرية قبل ما تظهر لأي حد. |
| `sse-parser.ts` | `src/lib/network/sse-parser.ts` | قراءة صيغة الأحداث نفسها: تفكيك الحقول وترتيبها. |
| `utf8-decoder.ts` | `src/lib/network/utf8-decoder.ts` | فك ترميز UTF-8 على دفعات، لأن الحرف العربي ممكن يوصل مقسوم على حدثين. |
| `markdown-parser.ts` | `src/features/chat/components/markdown-parser.ts` | تحويل نص الرد لعناصر تتعرض: فقرات، قوايل، قوايم، كود، جداول. |
| `markdown-inline.ts` | `src/features/chat/components/markdown-inline.ts` | الجزء الداخلي من نفس المحلل: التغميق والميل والكود واللينكات جوه السطر. |

## اللي مش موجود هنا

- `failure-sentences.ts` اللي كان في `src/lib/errors/` **مش محفوظ**. جدول الجمل اللي كان فيه اتنقل جوه `supabase/functions/_shared/turn_failure_test.ts`، عشان الاختبار ما يقراش من التطبيق. الجملة اللي بتتعرض لأي حد لسه بتيجي من السيرفر في `supabase/functions/_shared/turn_failure.ts`، وده المصدر الوحيد.
- `conversation-title` و`chat-retry` و`chat-stream-manager` و`media-service` و`config/env` و`lib/supabase/client`: ملفات التطبيق اللي الملفات دي كانت بتنادي عليها. اتشالت مع التطبيق.
