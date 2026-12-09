# سياسة توجيه الموديلات وبوابات القدرات

> هذا الملف هو المرجع الوحيد لتوجيه الموديلات في التطبيق. الكود اللي بينفّذ السياسة دي في
> `supabase/functions/ai-router/agent/routing_policy.ts`، والاختبارات في
> `routing_policy.test.ts` جنبه. كل رقم في الجداول اتقاس على مفتاح المشروع نفسه: مرة يوم
> ٩ ديسمبر ٢٠٢٦، ومرة تانية يوم ١٠ ديسمبر ٢٠٢٦ من ١:٤٧ لـ١:٥٣ الفجر، موديل موديل، من نفس
> المسار اللي الراوتر بينادي عليه. صفحة المزوّد مش دليل، ومالهاش أي وزن هنا.

## الخلاصة في ست سطور

1. المفتاح بيشوف **٥٠ موديل**: ٩ بيردوا دلوقتي، ٢ بيرجعوا صوت مش نص، ٥ كانوا بيردوا وخلّصوا الـ٢٠
   بتاعتهم النهاردة، ٢٤ حدّهم **صفر** من الأصل، ٤ مش موجودين خالص، و٦ موجودين بس مش على مسار الشات.
2. أقوى موديل بيرد على كل حاجة دلوقتي هو `gemini-4-hydrogen`: كلام، كتابة بقواعد، قراءة صورة،
   كود اتشغّل ونجح، ونداء أدوات كامل. **مالوش صف في الجداول**، وده السبب الوحيد إن الوكيل مش
   شغال عليه.
3. الكوتا المجانية **٢٠ طلب في اليوم لكل موديل**، بنص رسالة المزوّد نفسه. الـpro والصور والـomni
   والـlyria والبحث العميق مسجلين **صفر** طلبات على الفئة المجانية، يعني مش «مشغولين» — دول
   محتاجين تفعيل الفاتورة، والانتظار مابيغيّرش حاجة.
4. الشات والوكيل بيمشوا على `gemini-3.6-flash` (صف ٦)، والتخطيط والمراجعة على
   `gemini-3.5-flash-lite` (صف ٣) لأنه الوحيد اللي بيعلن الأدوار دي.
5. كل قدرة ليها شرط واحد واضح، ولو الشرط مش متحقق الوكيل بيقول السبب ويعمل البديل، ومش بيدّعي
   إنه نفّذ.
6. الوكيل بيتصرف لوحده في القراءة، وبيجهّز ويعرض أي حاجة حد تاني هيشوفها، وبيسأل في الفلوس
   والحساب واللي مالهوش رجعة.

## ١. اللي بيشتغل النهاردة، لكل شغل

| الشغل | الموديل | الدليل اللي اتقاس | حالته في الجداول |
|---|---|---|---|
| الكلام والرد | `gemini-4-hydrogen` | رد صح على سؤالين منطق وسؤال حسابي | مالوش صف |
| الكتابة بقواعد | `gemini-4-hydrogen` | ٣ جمل، كل واحدة ≤ ١٥ كلمة، من غير الكلمة الممنوعة | مالوش صف |
| قراءة صورة | `gemini-4-hydrogen` | قرأ النص «ORANGE 47» وعدّ ٣ مثلثات صح | مالوش صف |
| كتابة كود | `gemini-4-hydrogen` | دالة اتشغّلت وطلعت النتيجة الصح على ٤ حالات | مالوش صف |
| نداء أدوات (الوكيل) | `gemini-4-hydrogen` | نداء أداة حقيقي، وبعده إجابة من نص نتيجة الأداة | مالوش صف |
| احتياطي أول | `gemini-3.5-flash-lite` | الأربعة كلهم ما عدا الكتابة (٤٢٩ لحظي) + ٣ موصلات كاملة | صف ٣، مفعّل |
| احتياطي تاني | `gemini-3.6-flash` | كلام + كود + Gmail كامل (٩ ديسمبر) | صف ٦، مفعّل |

قاعدة الاختيار: الموديل مايتحسبش «شغال» غير لما القياس يقول إنه رد، والشغل مايتحسبش «شغال» غير لما
الموديل عمله فعلًا. اللي بيعلن قدرة من غير قياس بيتبلّغ عنه في اللوج، ومش بيتحسب.

## ١.ب الجرد الكامل: ٥٠ موديل، ست حالات

**بيردوا دلوقتي (٩):** `gemini-4-hydrogen`، `gemini-3-flash-preview`، `gemini-3.1-flash-lite`،
`gemini-3.1-flash-lite-preview`، `gemini-3.5-flash-lite`، `gemini-flash-lite-latest`،
`gemini-robotics-er-2-preview`، `gemma-4-31b-it`، `gemma-4-26b-a4b-it`.
الـgemma الاتنين بيسرّبوا وسوم `<thought>` في الرد وواحد منهم خد ١٠٤ ثانية على سؤالين، فمش صالحين
لحد يقرا منه. والروبوتات بيرد كلام عادي بس مش موديل شات عام.

**صوت مش نص (٢):** `gemini-3.5-transcribe`، `gemini-3.8-flash-tts` — بيرجعوا ٢٠٠، والمحتوى صوت،
ومسار الشات مش بيقراه.

**كانوا بيردوا وخلّصوا الـ٢٠ بتاعتهم النهاردة (٥):** `gemini-3.5-flash`، `gemini-3.6-flash`،
`gemini-3.7-flash`، `gemini-3.8-flash`، `gemini-flash-latest`. بيرجعوا بعد ٩:٥٩ الصبح بتوقيت
القاهرة، ومحسوبين شغالين في السياسة ومعاهم وقت الرجوع.

**حدّهم صفر على الفئة المجانية (٢٤):** `gemini-pro-latest`، `gemini-3.1-pro-preview`،
`gemini-3.1-pro-preview-customtools`، `gemini-4-carbon`، `gemini-4-neon`،
`gemini-omni-flash-preview`، `gemini-omni-1.1-flash`، `gemini-omni-1.2-flash`،
`deep-research-preview-04-2026`، `deep-research-max-preview-04-2026`،
`gemini-2.5-computer-use-preview-10-2025`، موديلات الصور (`gemini-2.5-flash-image`،
`gemini-3-pro-image`، `gemini-3-pro-image-preview`، `gemini-3.1-flash-image`،
`gemini-3.1-flash-image-preview`، `gemini-3.1-flash-lite-image`، `gemini-nano-banana-2.1`،
`gemini-nano-banana-3`، `nano-banana-pro-preview`)، و`lyria-3-clip-preview`،
`lyria-3-pro-preview`، `lyria-3.5`.

**مش موجودين خالص (٤):** `gemini-2.5-flash`، `gemini-2.5-flash-lite`، `gemini-2.5-pro`،
`gemini-4-argon` — ٤٠٤ من المزوّد نفسه.

**موجودين بس مش على مسار الشات (٦):** `antigravity-preview-05-2026`، `antigravity-preview-09-2026`،
`antigravity-preview-latest` (بيفتحوا على Interactions API بس)، و`gemini-2.5-flash-preview-tts`،
`gemini-3.1-flash-tts-preview`، `gemini-3.8-flash-lite-tts`.

## ١.ج الإعداد الواحد اللي بيتغير

الوكيل بيمشي على **`gemini-4-hydrogen`** بدل `gemini-3.6-flash`. ده معناه صف موديل جديد + أول
أولوية في مسار الشات، والصفّين اللي بيخدموا دلوقتي بينزلوا أولوية واحدة ويفضلوا في السلسلة
كاحتياطي. الصفوف كلها إضافية: مفيش صف بيتطفي، ومفيش مسار بيفضل من غير موديل. الملف
`supabase/migrations/20261210020000_strongest_measured_agent_model.sql` فيه التغيير والرجوع
بالظبط، **وهو على البرانش ومش مطبّق**.

## ١.د السلسلة: إزاي الراوتر بيحرّك الموديل، والأرقام بعد الدفعة

الراوتر مش بيقفل على موديل واحد في المسار: بيقرا مسار الشات (اللي هو **قائمة مسموح بيها**، مش
ترتيب تفضيل بس)، وبيمشي عليها واحد واحد، كل واحد بمهلة لوحده، وأول واحد يرد هو اللي بيخدم الطلب.
موديل بيرد ٤٢٩ بيتحسب محاولة فاشلة والباقي بيكمّل. والموديلات اللي المنصة اتعلمت إنها بتفشل
(`ai_model_health.auto_restricted`) بتتشال من القائمة قبل ما السلسلة تتبني أصلاً، فمابتتحاولش.

اللي كان ناقص مش الميكانيكا، اللي كان ناقص إن القائمة كان فيها صفّين شغالين. بعد الدفعة بقت:

| الترتيب | الموديل | ليه هنا |
|---|---|---|
| ١ | `gemini-4-hydrogen` | الأقوى، عمل الأربع شغلّات ونداء أدوات |
| ٢ | `gemini-3.6-flash` | شغال ومقاس، وصفّه موجود |
| ٣ | `gemini-3.5-flash-lite` | الاحتياطي القديم، ٣ موصلات كاملة |
| ٤ | `gemini-3-flash-preview` | عمل الأربعة |
| ٥ | `gemini-3.1-flash-lite` | عمل الأربعة |
| ٦ | `gemini-3.1-flash-lite-preview` | رد، ومعاه نداء أدوات |
| ٧ | `gemini-3.5-flash` | رد |
| ٨ | `gemini-3.7-flash` | رد |

**الأرقام بعد الدفعة:** تمن موديلات، كل واحد ليه **٢٠ طلب في اليوم** لوحده = **١٦٠ نداء في اليوم**.
- **الشات**: حوالي ١٦٠ رسالة في اليوم، لأن الشات مش بينفّذ الـpreflight.
- **الوكيل**: حوالي **٨٠ مهمة في اليوم**، لأن كل مهمة بتكلّف نداءين: واحد للفحص السريع وواحد للرد.
- التحذيرات: الاتنين بتوع 3.1 ممكن يكونوا بيشاركوا نفس الـ٢٠ (يبقى ١٤٠ مش ١٦٠، ومش هختبر ده
  بإنفاق رصيد)؛ و`gemini-3.8-flash` سايبه مطفّي زي ما إنت طلبت، ولو اتفتح يبقى ١٨٠؛ ولما التمن
  كلهم يخلصوا، الشخص بياخد نفس رسالة الاعتذار، بس متأخرة ساعات مش دقايق.

**الإصلاح اللي بيحمي الرصيد:** الفحص السريع كان بيبعت نداء حقيقي لست موديلات في كل طلب وكيل،
يعني الطلب الواحد كان ممكن ياكل ٧ من رصيد اليوم. بقى **فحص واحد**. لو فحص واحد مابيكفيش عشان
يمنع موديل بايظ من إنه يوصل لشخص، البديل الأرخص إننا نستغنى عن الفحص للموديل اللي لسه رد
في نفس الساعة، مش إننا نرجع لستة.

## ٢. بوابات القدرات: الشرط، والبديل لما الشرط ميتحققش

| القدرة | الشرط بالظبط | لو الشرط مش متحقق |
|---|---|---|
| استدعاء الأدوات | الموديل اللي هيشغّل الدور مقاس إنه بينادي أدوات (نداء أدوات حقيقي، مش إعلان) | يجاوب نص بس، ويقول صريح إن الجزء اللي محتاج أداة مش هينفع من غير موديل بيشتغل مع الأدوات |
| توليد صورة | مزود مفعّل بيخدم مسار صور + صف موديل صور نشط + صف سعر مفعّل | يجهّز وصف الصورة بالعربي والإنجليزي، ويقول إيه الناقص بالظبط |
| المونتاج | محرك المونتاج متوصل بطابور تنفيذ حقيقي | يجهّز خطة اللقطات كاملة (مدة كل لقطة وانتقالها) وتنفذها في الاستوديو |
| التواصل مع وكيل تاني | قناة تواصل بين الوكلاء موجودة فعلاً في التطبيق | يكتب الرسالة جاهزة، وإنت اللي تبعتها |
| البحث الحي | مفتاح بحث متظبط في أسرار الدالة | يقول إن ده محتاج بحث حي، ويدّيك اللي يعرفه من غير ما يختلق مصدر |
| كتابة ملف | الملف بيروح مساحتك إنت لوحدك | يجهّز الملف ويعرض محتواه، وينفّذ بعد موافقتك |

البوابات دي بتتطبق على سطح الأدوات نفسه اللي المخطِّط بيشوفه، فمفيش أداة معروضة وهو مش قادر
ينفّذها. الملف `routing_policy.ts` بيحوّل كل أداة للقدرة اللي بتحكمها (`capabilityForTool`)،
وبيرجّع الأداة «مش متاحة» ومعاها سببها.

## ٣. حدود التنفيذ: لوحده، ولا يجهّز ويعرض، ولا يسأل

| الحالة | القرار | اللي بيقوله |
|---|---|---|
| قراءة مابتغيّرش حاجة ومابتصرّفش فلوس | ينفّذ لوحده | لا شيء |
| كتابة حد تاني هيشوفها (إرسال، مشاركة، دعوة، تعليق، نشر، كوميت) | يجهّز ويعرض النص والمستلمين كاملين | «هجهزها وأوريك النص والمستلمين بالكامل قبل ما تتبعت» |
| صرف فلوس | يسأل، ويوري المبلغ بالظبط | «ده بيصرف فلوس... هوريك المبلغ بالظبط الأول» |
| تغيير في الحساب أو الصلاحيات أو الربط | يسأل، ويقول الخطوات | «ده بيغيّر في حسابك أو صلاحياتك» |
| حاجة مالهاش رجعة (حذف، سحب صلاحية، دمج، إصدار) | يسأل ويسمّي الشيء بالظبط | «الحاجة دي مالهاش رجعة» |
| كتابة فيها حقل ناقص أو غامض | يسأل سؤال واحد، ومش يخمّن | «محتاج حاجة واحدة ناقصة قبل ما أنفذ» |

الترتيب مهم: الفلوس والحساب واللي مالهوش رجعة بيسبقوا «جهّز واعرض». يعني إرسال بيفضّي محفظة
مش «يتجهّز ويتعرض»، ده «يسأل». القواعد دي هي نفس القواعد اللي إنت قررتها، مكتوبة مرة واحدة في
`resolveActionBoundary` بدل ما تكون متفرقة على الشاشات.

## ٤. لما مفيش موديل يقدر يعمل الشغل

الترتيب: موديل مقاس إنه شغال وبيعلن الدور من مجموعة `free_race`، وبعده `paid_fallback` لو
المجموعة دي مفعّلة، وبعده **مفيش**. الموديل اللي القياس بيقول إنه بيرد ٤٢٩ مابيدخلش السلسلة خالص.

لو السلسلة فاضية، الرسالة بتبقى صريحة: «مفيش موديل شغال عندنا يقدر ينفّذ الطلب ده دلوقتي، ومش
هرد عليك بجواب ناقص وأقولك إنه تم. اللي ناقص: موديل مفعّل ومقاس إنه شغال على مفتاح شغال.»
مفيش جواب مخترع، ومفيش ادّعاء نجاح.

## ٥. الموصلات: إيه اللي اتقاس فعلاً

الموديل مايقدرش يخدم طلب من Gmail أو Drive أو GitHub غير لما صفّه يعلن القدرة دي، والراوتر بيرفض قبل
ما ينادي الموديل أصلاً. عشان كده مفيش علم بيتحط إلا بعد اختبار كامل: بحث، وبعده قراءة العنصر اللي
رجع من البحث بالـ id بتاعه، وبعده إجابة فيها حقيقة مكنتش موجودة غير في المحتوى اللي اتقري.

| الموديل | Gmail | Drive | GitHub |
|---|---|---|---|
| `gemini-3.5-flash-lite` | ✅ كامل | ✅ كامل | ✅ كامل |
| `gemini-3.6-flash` | ✅ كامل | ⏳ لسه (الكوتا المجانية قطعت الاختبار) | ⏳ لسه |

يعني دلوقتي أي طلب من التلاتة ينفع يخدم، وبيخدمه الموديل اللي بيعلن القدرة. اللي لسه مش مقاس على
`gemini-3.6-flash` بيتحوّل تلقائيًا لـ`gemini-3.5-flash-lite`، وده شغل صح مش فشل. العلم اللي مش
مقاس بيتحسب وعد، والدالة `describeRoutingConflicts` بتنبّه على الاتجاهين: علم مرفوع من غير قياس،
وقياس من غير علم (وده اللي بيخلي مهارات الموصل ميتة وهي شغالة).

## ٦. اللي ناقص عند المزود، سطر لكل واحدة

- **موديلات pro والـomni والبحث العميق**: الكوتا المجانية مسجلة **صفر** طلب عليهم، مش مستنفدة.
  المطلوب تفعيل الفاتورة على حساب المزوّد، وبعدها بيشتغلوا على نفس المفتاح من غير أي مفتاح جديد.
- **توليد الصور**: نفس التفعيل بالظبط (كل موديلات الصور حدّها صفر)، وبعده صف موديل صور + صف سعر +
  مزود بيخدم مسار `/images/generations`. المزود الحالي مساره المتوافق مالوش صور، فالمطلوب مزود
  تاني (أو بوابة متوافقة) بعد التفعيل.
- **الصوت**: `gemini-3.8-flash-tts` بيرجع ٢٠٠ ومعاه صوت، بس مسار الشات مش بيقرا الصوت. محتاج مسار
  صوت مخصوص مش موديل جديد.
- **الـ embeddings**: مزود من نوع `openai` أو `openrouter` أو `custom` بمفتاح شغال، لأن الكود
  بيقبل الأنواع دي بس. مزود الموديلات الحالي مش داخل في القائمة أصلاً.

## 7. For whoever maintains this next (English)

- The policy is pure code in `agent/routing_policy.ts`: no imports, no database, no env. Inputs are
  facts the caller already holds, so it is testable on its own.
- Measurements live in `MEASURED_MODELS`. When a model is added, measure it first (a chat completion
  and a tool call through `.../v1beta/openai/chat/completions` with the project's own key), then add
  the row here. A row without a measurement is treated as untrusted by `isMeasuredUsable`.
- Connector flags are measured the same way and recorded in `connectorRoundTrip`: a search call, a
  fetch call using an id taken from the search result, and a final answer quoting a fact that only
  the fetched payload contained. `measuredConnectorFlags` is the only source those flags should come
  from, and `describeRoutingConflicts` reports both directions of drift.
- Two different 429s, kept apart on purpose. `quota_blocked` is the provider reporting a daily
  allowance of zero for that model on the free tier: waiting never helps, only billing does.
  A model whose 20/day allowance is simply spent stays `usable` with `dailyLimit` and
  `exhaustedUntil` set, so it steps down for the rest of the day and comes back by itself.
  `isAvailableNow` reads that clock; `strongestFor(job)` picks the strongest model that has
  actually done that job and is free to answer right now.
- A burst of probes exhausts a model for the day. Measure models one at a time, and treat a 429
  as a measurement of the allowance, not of the model.
- The free chain is the chat route allowlist, walked one candidate at a time. It used to be capped
  at five candidates, which made a sixth row unreachable; the cap is now the pool size. Adding a
  model to the chain is a route row, not a code change.
- `preflight_probe_max_models` is 1. Every probe is a real `max_tokens: 1` completion charged to
  that model's daily allowance, so six probes per agent request spent six answers to protect one.
- Wiring: `agent/tool_registry.ts` carries each tool's boundary; `ai-router/index.ts` applies
  `gateToolSurface` to the agent tool list and logs `describeRoutingConflicts` once per request in
  agent mode. Nothing in the router's candidate ordering changed.
- `describeRoutingConflicts` is a log, not a block. It names enabled rows the provider refuses, roles
  nobody can serve, and capability flags with no measurement behind them.
