# توزيع الشغل على الموديلات، وقطع الاستهلاك، ودوران المفاتيح

> مبني على جرد اتقرأ من الـvault واتأكد بمكالمة واحدة لكل مفتاح يوم ١٠ ديسمبر ٢٠٢٦ الساعة ٢:٠٥
> الفجر. الجرد في `model-routing-policy.md`. مفيش رقم هنا من صفحة مزوّد: كل رقم من المفتاح نفسه
> (هيدرز الـrate limit، أو payload الـ429، أو رد `/key`).

## ١. التوزيع: الشغل على الموديل، والموديل اللي الشخص بيحس بالفرق

القاعدة: أغلى موديل يروح للحاجة اللي الشخص بيقراها بنفسه، والرخيص ياخد الباقي. مش المطلوب نستخدم
موديلات أقل، المطلوب نبطل نصرف موديل غالي على شغل موديل رخيص بيعمله بنفس الجودة.

| الشغل | الموديل الأول | الاحتياطي | ليه |
|---|---|---|---|
| الكلام والكتابة (اللي الشخص بيقراه) | `gemini-4-hydrogen` | `gemini-3.6-flash` ثم `gpt-oss-120b` | الوحيد اللي عدّى الأربع شغلّات: كلام، كتابة بقواعد، قراءة صورة، كود |
| حلقة الوكيل (أدوات، خطوات كتير) | `gpt-oss-120b` على Groq | `gemini-3.6-flash` ثم `agnes-3.0-flash` | Groq ماعندهاش سقف يومي في هيدرز المفتاح (١٠٠٠ طلب/دقيقة، ٨٠٠٠ توكن/دقيقة)، ونداء الأدوات مقاس عليه |
| شغل رخيص بالجملة (تلخيص، تصنيف، استخراج، عناوين) | `gpt-oss-20b` على Groq | `agnes-3.0-flash` ثم موديلات OpenRouter المجانية | أسرع وأرخص، وعدّى الكتابة ونداء الأدوات |
| قراءة صورة | `gemini-4-hydrogen` | `nemotron-3.5-super-vl:free` على OpenRouter | الاتنين قرأوا الصورة اللي رسمتها صح |
| توليد صورة | `agnes-image-2.1-flash` | `agnes-image-2.0-flash` | اتقاس: ٢٠٠ وملف PNG واحد ميجا (شوف آخر الملف) |
| تخطيط ومراجعة | `gemini-3.5-flash-lite` | `gpt-oss-120b` | الموديل الوحيد اللي بيعلن الأدوار دي واتقاس عليها |
| embeddings | مفاتيح Voyage (٨) | — | محتاج صف مزود من نوع `custom`، لأن الكود بيقبل openai/openrouter/custom بس |

**اللي مش في الجدول وليه:** موديلات Agnes الـpro بترجع ٤٠٣ «Insufficient user quota, remaining
$0.00» — يعني مدفوعة ورصيدها صفر، والـflash هو اللي شغال. وTokenHarbor عنده ٩٥ موديل منهم
claude-opus-5.5 وgpt-6-luna، وكلهم ٤٠٢ لحد ما Wallet يتشحن.

## ٢. قطع الاستهلاك، كل واحدة برقمها

| القطع | اللي بيوفره | اللي بيخسره في الجودة |
|---|---|---|
| الفحص السريع من ٦ لـ١ (مكتوب) | ٥ نداءات حقيقية في كل طلب وكيل، يعني ~٨٣٪ من رصيد الفحص | موديل باظ في نص اليوم بيتكشف بعد محاولة واحدة بدل ستة |
| تشغيل الكاش الدلالي في وضع الوكيل | طلب مكرر بنفس المعنى بيتكلف صفر بدل مكالمة كاملة. الكاش شغال في الشات ومتقفّل في الوكيل (`index.ts:1700`) | جواب مخزّن ممكن يبقى قديم؛ الحل: مايتخزنش غير اللي مامشاش فيه أداة |
| شيل `JSON.stringify(tools)` من نص الـplanner | ~٧٠٠–١٠٠٠ توكن في كل خطوة، والـschemas أصلاً بتتبعت في باراميتر `tools` | مفيش، نفس المعلومة بتوصل مرتين |
| بلوكات إرشاد planner وcoordinator بتتبني كل خطوة | ~٢٠٠–٤٠٠ توكن في الخطوة | مفيش لو اتخزنت مرة لكل مهمة |
| تقصير نص النظام (متوسط الدخل الحقيقي ٢٥٤٥ توكن لكل نداء) | كل ١٠٠٠ توكن بتتشال = ~٤٠٪ زيادة في عدد المكالمات اللي Groq يستحملها في الدقيقة (سقفه ٨٠٠٠ توكن/دقيقة) | لازم يتقاس قبل وبعد، مش بالحس |

اللي **مش** هيقطع: مفيش إعادة محاولة لنفس الموديل الفاشل (الحلقة بتكمّل على اللي بعده)، وده سلوك
سليم ومش محتاج تغيير.

## ٣. دوران المفاتيح: اللي موجود، واللي ناقص

**الموجود:** جدول `ai_provider_keys` فيه كل اللي محتاجينه (label, vault_secret_id, models[],
priority, status, cooldown_until, consecutive_failures, last_probe_*). وجدول
`suly_provider_key_status`، وسجل تبديل `suly_provider_key_switch_log`، ودالة `provider-key-probe`
بمفتاح cron بتاعها، وجدول `service_key_health` فيه ٣٤ هوية مفتاح. يعني الآلة اتبنت.

**اللي ناقص:** الجدول **فاضي**، والراوتر مابيقراهوش أصلاً: بيجيب مفتاح واحد لكل مزود من
`suly_service_get_provider_api_key(provider_id)`. مفيش دوران مفاتيح في أي مكان في الراوتر.

**أصغر تغيير يوصلنا للدوران:**
1. صف في `ai_provider_keys` لكل مفتاح من الـ١٢، ومعاه الموديلات اللي بيخدمها والأولوية.
2. دالة اختيار مفتاح في الراوتر: لموديل معيّن، خد أول مفتاح بيخدمه و`cooldown_until` بتاعه فات،
   وسجّل الفشل بـcooldown على المفتاح ده بس.
3. سيب الدالة القديمة كاحتياطي لما الجدول يبقى فاضي.

ده migration + حوالي ١٠٠ سطر كود. من غير كده، ٢ Gemini و٢ Groq و٥ OpenRouter قاعدين على الأرض،
والتطبيق بيشوف مفتاح واحد لكل مزود.

## ٤. اللي اتغير في الحساب بسبب الجرد

- **الصور بقت متاحة.** الموديل اللي بيولّد صور موجود على مفتاح Agnes اللي معاه من الأول، والبوابة
  اللي بتقول «مفيش مزود صور» كانت بتقرا مزود Gemini بس. اتقاس: طلب واحد رجّع ٢٠٠ وملف PNG
  ١٠٢٤×١٠٢٤.
- **السقف اليومي اتضاعف على الأقل.** Gemini لوحده بقى ٢ × ٨ موديلات × ٢٠ = ٣٢٠ طلب في اليوم،
  بدل ٤٠.
- **Groq هو اللي يستحمل الشغل الكتير**، مش Gemini: سقفه بالتوكن في الدقيقة، مافيش سقف يومي ظاهر.

## 5. For whoever maintains this next (English)

- The distribution above is assigned from measurements, not from vendor tiers: every "primary" row
  completed the job it is assigned to. `agnes-3.0-pro` and everything on TokenHarbor are excluded
  because they answer 403/402, not because they are weak.
- The cuts are ordered by how much they save and how little they cost in quality. The two that save
  most and cost nothing are the tool-JSON line and the agent-mode cache; the prompt trim is the one
  that needs a before/after measurement before it ships.
- Key rotation needs `ai_provider_keys` populated and a key picker in the router. The table and the
  probe function already exist; the router does not read the table today.
- Image generation works on the Agnes provider through `/v1/images/generations`. The capability gate
  reports `no_image_provider` because it only looks at the Gemini provider row, which has no images
  path. That is a gate bug, not a missing capability.
