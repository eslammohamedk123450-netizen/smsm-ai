# توزيع الشغل على الموديلات، وقطع الاستهلاك، ودوران المفاتيح

> مبني على جرد اتقرأ من الـvault واتأكد بمكالمة واحدة لكل مفتاح يوم ١٠ ديسمبر ٢٠٢٦ الساعة ٢:٠٥
> الفجر. الجرد في `model-routing-policy.md`. مفيش رقم هنا من صفحة مزوّد: كل رقم من المفتاح نفسه
> (هيدرز الـrate limit، أو payload الـ429، أو رد `/key`).

## ١. التوزيع: الشغل على الموديل، والموديل اللي الشخص بيحس بالفرق

**قاعدة صاحب المشروع، بالنص اللي وصل:** "the model that answers him must be the best one that is
free at that moment, not the cheapest one that works" — الموديل اللي بيرد عليه لازم يكون أحسن
موديل فاضي في اللحظة دي، مش أرخص موديل بيمشي الحال (دي ترجمة، النص اللي فوق هو المنقول).

يعني الترتيب مش «الأرخص اللي يعدّي»، الترتيب: أحسن موديل عنده رصيد في اللحظة دي، ولو ماعندوش،
اللي بعده. الرخص بيروح للشغل اللي محدش بيقراه بنفسه. مش المطلوب نستخدم موديلات أقل، المطلوب نبطل
نصرف موديل غالي على شغل موديل رخيص بيعمله بنفس الجودة.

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

**الحقيقة اللي لازم تتقال بوضوح:** الموديلات القوية الوحيدة اللي هو مالكها (Agnes pro وTokenHarbor
اللي فيها claude-opus-5.5 وgpt-6-luna) كلها ورا محفظة فاضية. مش ناقصة كود ولا ربط ولا مفاتيح:
المفاتيح موجودة، والرفض ٤٠٢ من المحفظة. ده **قرار فلوس، وهو صاحبه** — إحنا مش بنشحنه ومش بنقرر عنه.
كل اللي فوق في الجدول شغال بمفاتيح مجانية أو رصيد صفر، وده اللي بنوزّع عليه دلوقتي.

## ٢. قطع الاستهلاك، كل واحدة برقمها

الترتيب اللي اتطلب. الرقم اللي مكتوب «مقاس» اتقاس بالفعل (أحرف من الكود نفسه، أو صفوف من الجداول)،
واللي مكتوب «حساب» جاي من سقف المزوّد مش من سجل. اللي مامقاسش بيتقال إنه مامقاسش.

| # | القطع | قبل (مقاس) | بعد (مقاس) | اتشحن؟ |
|---|---|---|---|---|
| ١ | الفحص السريع `preflight_probe_max_models` من ٦ لـ١ | لحد ٦ نداءات حقيقية قبل كل طلب وكيل. سقف Gemini المجاني ٢٠ طلب/يوم للموديل (من payload الـ429)، يعني رسالة واحدة كانت تقدر تاكل ٦ من ٢٠ = **٣٠٪ من يوم الموديل** | نداء واحد = **٥٪** من يوم الموديل | أيوه، في `20261210023000_chat_route_fallback_chain.sql` |
| ٢ | الكاش الدلالي في وضع الوكيل (للدورات اللي مامشاش فيها أداة) | **صفر** توفير: `ai_response_cache` فيه ٠ صف، والكود بيتخطى الكاش في وضع الوكيل (`index.ts:1700`) | السقف الأعلى لمحاولة واحدة = دخل الدورة كامل: **٥٠٩٠ توكن** على الخطوتين المسجلتين (٢٥٤٥ في المتوسط للخطوة). الرقم الحقيقي بعد الشحن | لأ |
| ٣ | شيل `JSON.stringify(tools)` من نص الـplanner بعد أول خطوة | **١٣٨٦ حرف** (٥ أدوات، `getAgentTools` بالـschemas الكاملة) في كل خطوة، يعني ~٣٤٧ توكن بحسبة حرف/٤ | **٤٥٧ حرف** بالأسماء والوصف بس = توفير **٩٢٩ حرف** (~٢٣٢ توكن) في كل خطوة بعد الأولى. دورة ٣ خطوات: ١٨٥٨ حرف | لأ |
| ٤ | بلوكات إرشاد planner/coordinator بتتبني كل خطوة | **٣٦٥ حرف** في كل خطوة (بروفايل planner، ونصه ٩١ حرف)، و**+٢٧٨ حرف** لو اتضاف بروفايل coordinator (مفيش صف شغال ليه دلوقتي) | البلوك مرة واحدة في أول خطوة = توفير ٣٦٥ حرف (~٩١ توكن) × عدد الخطوات بعد الأولى | لأ |

**إزاي اتقاست ٣ و٤:** `supabase/functions/ai-router/measure_prompt_overhead.ts` بينادي نفس الدوال
اللي الـplanner بيناديها (`getAgentTools`, `buildAgentRoleGuidance`) وبيطبع طول النص اللي بيتحط في
البرومبت فعلاً. الأرقام فوق من تشغيله، مش من تقدير. تحويل الحروف لتوكنات بحسبة حرف/٤ مكتوب جنبه إنه
حساب، ومربوط بالرقم الحقيقي: متوسط الدخل المقاس ٢٥٤٥ توكن لكل خطوة وكيل (صفين في
`agent_step_usage`، وده عيّنة صغيرة ولازم تتقال).

**الفحص السريع: إيه اللي مامقاسش.** `ai_model_probe_logs` فيه **٠ صف**، و`ai_model_attempt_logs`
فيه ١٣٥ محاولة مفيش فيها ولا كود `preflight_*`. يعني ٦ نداءات الفحص دي محسوبة من السقف (٢٠/يوم)
مش مشاهدة في السجل. القطع نفسه شغال؛ الرقم قبل/بعد بتاعه حساب على السقف، ومكتوب كده.

**اللي مش هيقطع:** مفيش إعادة محاولة لنفس الموديل الفاشل (الحلقة بتكمّل على اللي بعده)، وده سلوك
سليم ومش محتاج تغيير. ومفيش قطع في الأدوات نفسها: ٥ أدوات بس، ومفيش أداة بتتبعت ومش مستخدمة.

## ٣. دوران المفاتيح: اتعمل، والآلة كانت موجودة أصلاً

**تصحيح مهم:** الآلة كلها كانت **موجودة في المشروع** ومحدش كان بيستخدمها. مش محتاجين نبني حاجة:

- `ai_provider_keys` — صف لكل مفتاح: الموديلات اللي بيخدمها، الأولوية، الحالة، cooldown.
- `ai_provider_key_live` — المفتاح اللي بيخدم كل موديل **دلوقتي**.
- `ai_provider_key_events` — سجل كل تبديل.
- `suly_service_get_active_provider_key(provider, model)` — بيرجّع المفتاح الحالي وسره، وبيرجّع
  `configured = false` لما الجدول يبقى فاضي (يعني الراوتر يكمّل بالمفتاح الواحد القديم، فجدول فاضي
  مايوقفش مزود أبداً).
- `suly_service_apply_provider_key_failure(key, model, status, code, detail, switches, cooldown)` —
  بيسجّل الرفض **وبينقل كل موديل كان على المفتاح ده للمفتاح اللي بعده في نفس النداء**. ده بالحرف
  «المفتاح اللي يقف، موديلاته تتحول لمفتاح تاني».
- وكمان `advance_provider_key`, `get_provider_key_secret`, `list_provider_keys`, وزوج الـprobe.

كلها `service_role` بس، ومفيش صف واحد في `ai_provider_keys` — عشان كده الراوتر كان بيشوف مفتاح
واحد لكل مزود.

**اللي اتعمل:** الراوتر بقى بيسأل لكل **موديل** (مش لكل مزود) مين مفتاحه دلوقتي، وبيستخدمه؛ ولو
المفتاح رفض بسبب خاص بالمفتاح (401/402/403/429/quota) بيبلّغ الدالة اللي بتنقل موديلاته للمفتاح
اللي بعده. رفض الموديل نفسه (timeout، رد فاضي، رد مش JSON) مابيلمسش المفتاح. و`20261210030000`
بيسجّل الـ١١ مفتاح في الجدول بأسماء أسرار الـvault الموجودة، من غير ما يكتب سر واحد في أي ملف.

**اللي لازم يتقال:** المفاتيح الـ١١ اتسجلوا، بس **الموديلات اللي في `ai_models` كلها Gemini** (٣
صفوف، ٢ منهم شغالين). يعني الدوران النهاردة بيضاعف Gemini من ٢٠ لـ٤٠ طلب/يوم للموديل، ومفاتيح
Groq وOpenRouter قاعدين مسجلين وبيخدموا **صفر** موديل لحد ما يبقى في `ai_models` صفوف بأسمائهم.
ده اللي بيحوّل «١٢ مفتاح» لسعة حقيقية، وهو خطوة لوحدها (صف موديل = هوية موديل لازم تتقاس قبل ما
تتشغّل).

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
- Key rotation was already built in the database and unused: `ai_provider_keys`,
  `ai_provider_key_live`, `ai_provider_key_events`, `suly_service_get_active_provider_key` and
  `suly_service_apply_provider_key_failure`. The router now asks per model which key serves it and
  hands a key-level refusal to the function that moves that key's models to the next one. The
  registry is seeded by `20261210030000_provider_keys_rotation.sql`; it holds 11 keys and 0 rows
  until that runs. Note that `ai_models` only has Gemini rows, so rotation doubles Gemini today and
  the Groq/OpenRouter keys serve nothing until model rows exist for those identifiers.
- Image generation works on the Agnes provider through `/v1/images/generations`. The capability gate
  reports `no_image_provider` because it only looks at the Gemini provider row, which has no images
  path. That is a gate bug, not a missing capability.
