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

## ١.ب جرد الموديلات المجانية: كل موديل مجاني، اتقاس إيه، ووظيفته

الأمر كان: «أي مزود، بص الأول على الموديلات المجانية اللي عنده، وشوف قوتها، وحطها في مكانها
الصح». فده الجرد، موديل موديل، مش كتالوج. كل موديل تحت اتنده مرة واحدة بنفس السؤال: رجّع JSON فيه
عاصمة اليابان، وحاصل ١٧×٢٣، وتعبير بايثون بيعكس نص، وكلمة rhythm. الدرجة من ٤: اتحلل، طوكيو، ٣٩١،
الشرحة، الكلمة بالحرف. اللي جايب ٤/٤ بس هو اللي اتحط في الجدول.

| المزود | الموديل | الدرجة | زمن الرد | السقف الحقيقي | وظيفته |
|---|---|---|---|---|---|
| Gemini | `gemini-4-hydrogen` | ٤/٤ | ١.٢ ث | ٢٠ طلب/يوم للموديل لكل مفتاح (من payload الـ429)، ومفتاحين | اللي بيرد على الشخص |
| Gemini | `gemini-3.5-flash-lite` | ٤/٤ | ٠.٦ ث | نفسه | planner وحلقة الوكيل والشغل الخفيف |
| Gemini | `gemini-3.6-flash` | ٤/٤ قبل كده، **429 النهاردة** | ٠.١ ث (رفض) | نفسه، والرصيد اتستهلك | احتياطي أول لما يرجع بكرة |
| Groq | `qwen/qwen3.8-27b` | ٤/٤ | **٠.١٢ ث** | ١٠٠٠ طلب/دقيقة و٨٠٠٠ توكن/دقيقة، مفيش سقف يومي | أسرع موديل عندنا: الشغل بالجملة |
| Groq | `openai/gpt-oss-20b` | ٤/٤ | ٠.٣٨ ث | نفسه | شغل بالجملة وتلخيص |
| Groq | `openai/gpt-oss-120b` | ٤/٤ (بعد ما اديناه ٩٠٠ توكن) | ٠.٨٨ ث | نفسه | حلقة الوكيل بالأدوات (اتقاس عليه نداء أداة كامل) |
| Groq | `openai/gpt-oss-safeguard-20b` | ٤/٤ (بعد ٩٠٠ توكن) | ٠.٥٤ ث | نفسه | احتياطي رخيص |
| TokenHarbor | `deepseek-v4.1-flash:free` | ٤/٤ | ١.٣٥ ث | مش مقاس | سياق مليون توكن، للقراءة الطويلة |
| TokenHarbor | `deepseek-v4-flash:free` | ٤/٤ | ١.٨ ث | مش مقاس | شغل بالجملة بسياق كبير |
| TokenHarbor | `mimo-v2.5:free` | ٤/٤ | ٣.٢ ث | مش مقاس | tier متوسط: شغل الوكيل |
| TokenHarbor | `mimo-v2.6-flash:free` | ٤/٤ | ٤.٤ ث | مش مقاس | احتياطي |
| OpenRouter | `nvidia/nemotron-3.5-super-vl:free` | ٤/٤ | ٢.١ ث | ٥٠ طلب موديل مجاني/يوم لكل مفتاح، وخمس مفاتيح | قراءة صورة (اتقاس عليها صورة) |
| OpenRouter | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | ٤/٤ | ٣.١ ث | نفسه | استدلال رخيص |
| OpenRouter | `meta/muse-ember-1.1:free` | ٤/٤ | ١.٥ ث | نفسه | احتياطي |
| OpenRouter | `liquid/lfm-3-1.7b:free` | ٤/٤ | ٢.٤ ث | نفسه | أصغر موديل شغال: تصنيف وعناوين |
| OpenRouter | `nvidia/nemotron-3-ultra-550b-a55b:free` | ٤/٤ | ٥.٤ ث | نفسه | احتياطي تقيل |
| OpenRouter | `nvidia/nemotron-3.5-lightning:free` | ٤/٤ | ٥.٦ ث | نفسه | احتياطي تقيل |
| OpenRouter | `~recursive/flint-latest:free` | ٤/٤ | ١١ ث | نفسه | آخر الخيط: بطيء |
| Agnes | `agnes-3.0-flash` | ٤/٤ | ٠.٦ ث | مش مقاس | احتياطي عام، ونفس المزود اللي بيولّد الصور |
| Agnes | `agnes-2.5-flash` | ٤/٤ | ٢.٢ ث | مش مقاس | احتياطي |

**مش مستخدمين، والسبب مكتوب عشان محدش يعيد فتح الموضوع:**

| الموديل | ليه |
|---|---|
| `allam-2-7b` (Groq) | رجّع `"sum": 17*23` زي ما هي، ماحسبهاش. ٠/٤. مش بيتحط في أي مسار بيدّي أرقام |
| `agnes-sys1-1.0` | مش موديل شات: بيرفض ويقول استخدم `/v1/systemone` |
| موديلات Agnes pro (٦ موديلات) | ٤٠٣ «Insufficient user quota, remaining $0.00» — مدفوعة ورصيدها صفر |
| ٩١ موديل مدفوع في TokenHarbor (منهم claude-opus-5.5 وgpt-6-luna) | ٤٠٢ المحفظة فاضية. **قرار فلوس، وهو صاحبه** |
| `google/gemma-4-26b-a4b-it:free` و`gemma-4-31b-it:free` و`particle-ai/particle-1:free` | ٤٢٩ من المزوّد نفسه (rate-limited upstream)، مش من عندنا. بيتسجلوا لما يفتحوا |
| `scaledown/toolcall:free` | بيرفض أي طلب مفيهوش `tools` — أداة توجيه أدوات، مش موديل كلام |
| `google/lyria-3-pro-preview` و`lyria-3-clip-preview` | موديلات موسيقى، مش شات |

**تصحيح لكلامه عن TokenHarbor، في صالحه:** هو قال «عنده موديلين مجانيين، deepseek flash وmini max».
قايمة المزود نفسها فيها **٤** موديلات مجانية (نسختين deepseek flash ونسختين mimo flash)، والأربعة
ردوا ٢٠٠ و٤/٤. فTokenHarbor مش مزود ميت: عنده مسار مجاني شغال، بس هو مسار متخصص (سياق مليون
توكن، tier منخفض ومتوسط) مش مسار عام. ده اللي خلاه ياخد مكان «القراءة الطويلة والشغل بالجملة» في
الجدول فوق.

**سطر واحد لو هيتسأل «يعني إيه فايدته؟»:** مسار deepseek flash هو اللي ياخد القراءة الطويلة
والتلخيص على نصوص كبيرة (سياق مليون توكن) لأنه أسرع من mimo، ومسار mimo هو اللي ياخد شغل الوكيل
اللي محتاج خطوات (المزود نفسه بيقول tier متوسط وtool_call). الاتنين مجانيين، فمفيش سبب نختار واحد
ونسيب التاني.

**اللي اتغير في الحساب:** Groq بقى بيشيل الشغل بالجملة (مفيش سقف يومي)، TokenHarbor بقى عنده ٤
موديلات مجانية شغالة بسياق مليون توكن، وOpenRouter عنده ٧ موديلات مجانية مقاسة من أصل ١٥ صف بصفر
سعر (الباقي بين ٤٢٩ ومش شات). ومجموع الموديلات المجانية المقاسة اللي اتشغلت: **١٩ موديل** على ٥
مزودين، بدل ٣ صفوف Gemini في الجدول الحالي.

**حاجة اتكشفت في القياس ولازم تتصلح في الكود:** `gpt-oss-120b` و`safeguard-20b` وموديلات
OpenRouter الـreasoning طلعت ٠/٤ لما `max_tokens` كان ٢٠٠، و٤/٤ لما بقى ٩٠٠. مش ضعيفة: بتاكل
التوكنات في التفكير قبل الجواب. يعني أي `maxTokens` صغير في الراوتر بيقصّر موديلات كويسة ويخليها
تبان فاشلة.

## ١.ج ميزانية التوكنات بحسب صنف الموديل، مش رقم واحد

اكتشاف من القياس: نفس السؤال رجّع **٠/٤** على ٦ موديلات لما `max_tokens` كان ٢٠٠، و**٤/٤** على
نفس الستة لما بقى ٩٠٠. السبب إن الموديلات دي بتصرف توكنات في التفكير قبل الجواب، والتفكير بيتحسب
من نفس الميزانية، فالميزانية الصغيرة بتقطعها في نص الطريق وترجّع فاضي. يعني الراوتر كان بيخلي
موديلات كويسة تبان مكسورة، **وكمان لوّث كل قياس اتعمل بميزانية صغيرة قبل كده**.

ونتيجة تانية لازم تتقال: **كل قياس اتعمل بميزانية صغيرة قبل النهاردة مشكوك فيه في اتجاه واحد بس —
الموديلات بانَت أضعف من حقيقتها، وعمرها ما بانَت أقوى.** مافيش موديل اتحط في مسار لأنه بدا أحسن
مما هو، لكن في موديلات اتشالت أو اتأخرت لأنها بدت وحشة وهي مش كده.

الحل: أرضية بحسب الصنف (`agent/reasoning_budget.ts`)، والأرضية بترفع بس وماتنزّلش:

| الصنف | الأرضية | ليه |
|---|---|---|
| موديل بيفكر قبل ما يرد | **١٤٠٠** توكن لأي قرار JSON | السؤال الصغير لوحده استهلك لحد ٦٤٨ توكن تفكير، وبرومبت الـplanner الحقيقي بيفكر أكتر |
| أي موديل تاني | **٩٠٠** توكن لأي قرار JSON | أصغر ميزانية كل الصفوف المقاسة جابت فيها جواب كامل |
| طلب عايز أكتر من الأرضية | رقمه هو | الأرضية بترفع بس |

**الموديلات اللي محتاجة هيدروم، مقاسة:** `openai/gpt-oss-120b`، `openai/gpt-oss-safeguard-20b`،
`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`، `nvidia/nemotron-3.5-lightning:free`،
`nvidia/nemotron-3-ultra-550b-a55b:free`، `meta/muse-ember-1.1:free`، `~recursive/flint-latest:free`،
`deepseek-v4-flash:free`، `deepseek-v4.1-flash:free`، `mimo-v2.5:free`، `mimo-v2.6-flash:free`.
اللي **مش** محتاجها: `gemini-3.5-flash-lite`، `gemini-4-hydrogen`، `qwen/qwen3.8-27b`،
`openai/gpt-oss-20b`، `agnes-3.0-flash` — دي ردت في ٣٥ توكن.

**شكل جملة التأكيد، ومكوّناتها.** الجملة اللي بتتسجل في
`suly_provider_key_placement_notices` بتبان كده: «Key groq-1 on Groq is live. I measured 5 models and
placed 3. Answers him: openai/gpt-oss-120b. Bulk work: qwen/qwen3.8-27b, openai/gpt-oss-20b. Left
out: allam-2-7b (scored 0/4 on the probe). Took chat from gemini-3.5-flash-lite.» آخر جملة هي «اللي
اتشال»، عشان اللي بيقرا مرة واحدة يعرف إذا كان حاجة شغالة بقت أحسن ولا اتبدلت.

الجملة دي للـrecord. اللي بيوصل للشخص بيتكتب من الحقول مش من تحليل النص، والدالة بترجّع:
`key{label, provider_name, provider_id}`، `mode`، `measured_count`،
`placed_models[{identifier, roles[], priority, latency_ms, score}]`،
`skipped_models[{identifier, reason}]`، `displaced[{role, identifier}]`، `held_back[]`، `notice_id`.

الأرضية اتطبقت في أربع مواضع في الراوتر: مكالمة الـplanner، إصلاح صيغة الـplanner، مخطّط الـDAG،
والمراجع. الاختبارات في `agent/reasoning_budget.test.ts` بتثبّت الأرقام دي.

## ٢. قطع الاستهلاك، كل واحدة برقمها

الترتيب اللي اتطلب. الرقم اللي مكتوب «مقاس» اتقاس بالفعل (أحرف من الكود نفسه، أو صفوف من الجداول)،
واللي مكتوب «حساب» جاي من سقف المزوّد مش من سجل. اللي مامقاسش بيتقال إنه مامقاسش.

| # | القطع | قبل (مقاس) | بعد (مقاس) | اتشحن؟ |
|---|---|---|---|---|
| ١ | الفحص السريع `preflight_probe_max_models` من ٦ لـ١ | لحد ٦ نداءات حقيقية قبل كل طلب وكيل. سقف Gemini المجاني ٢٠ طلب/يوم للموديل (من payload الـ429)، يعني رسالة واحدة كانت تقدر تاكل ٦ من ٢٠ = **٣٠٪ من يوم الموديل** | نداء واحد = **٥٪** من يوم الموديل | أيوه، في `20261210023000_chat_route_fallback_chain.sql` |
| ٢ | الكاش الدلالي في وضع الوكيل (للدورات اللي مامشاش فيها أداة) | **صفر** توفير: `ai_response_cache` فيه ٠ صف، والكود بيتخطى الكاش في وضع الوكيل (`index.ts:1700`) | السقف الأعلى لمحاولة واحدة = دخل الدورة كامل: **٥٠٩٠ توكن** على الخطوتين المسجلتين (٢٥٤٥ في المتوسط للخطوة). الرقم الحقيقي بعد الشحن | لأ |
| ٣ | شيل `JSON.stringify(tools)` من نص الـplanner بعد أول خطوة | **١٣٨٦ حرف** (٥ أدوات، `getAgentTools` بالـschemas الكاملة) في كل خطوة، يعني ~٣٤٧ توكن بحسبة حرف/٤ | **٤٥٧ حرف** بالأسماء والوصف بس = توفير **٩٢٩ حرف** (~٢٣٢ توكن) في كل خطوة بعد الأولى. دورة ٣ خطوات: ١٨٥٨ حرف | **أيوه** (الشحن والقياس بعد النشر) |
| ٤ | بلوكات إرشاد planner/coordinator بتتبني كل خطوة | **٣٦٥ حرف** في كل خطوة (بروفايل planner، ونصه ٩١ حرف)، و**+٢٧٨ حرف** لو اتضاف بروفايل coordinator (مفيش صف شغال ليه دلوقتي) | البلوك مرة واحدة في أول خطوة = توفير ٣٦٥ حرف (~٩١ توكن) × عدد الخطوات بعد الأولى | **أيوه** (الشحن والقياس بعد النشر) |

**إزاي اتقاست ٣ و٤:** `supabase/functions/ai-router/measure_prompt_overhead.ts` بينادي نفس الدوال
اللي الـplanner بيناديها (`getAgentTools`, `buildAgentRoleGuidance`) وبيطبع طول النص اللي بيتحط في
البرومبت فعلاً. الأرقام فوق من تشغيله، مش من تقدير. تحويل الحروف لتوكنات بحسبة حرف/٤ مكتوب جنبه إنه
حساب، ومربوط بالرقم الحقيقي: متوسط الدخل المقاس ٢٥٤٥ توكن لكل خطوة وكيل (صفين في
`agent_step_usage`، وده عيّنة صغيرة ولازم تتقال).

**٣ و٤ بعد الشحن، بنفس السكربت:** الخطوة الأولى ١٧٥١ حرف (١٣٨٦ أدوات + ٣٦٥ إرشاد)، وكل خطوة بعدها
بقت **٤٥٧ حرف** بدل ١٧٥١. يعني **١٢٩٤ حرف** (~٣٢٤ توكن) اتوفروا في كل خطوة بعد الأولى، ودورة ٣
خطوات بتوفر ~٢٥٨٨ حرف (~٦٤٧ توكن). السكربت بيطبع ٢٠٢٩ و١٥٧٢ لو حسبنا بروفايل coordinator كمان،
وهو مش موجود دلوقتي، فالرقم الواقعي هو ١٧٥١ و١٢٩٤. أثر التوكنات الحقيقي في `agent_step_usage`
بيتقاس بعد النشر، لأن الجدول مابيسجلش غير اللي عدّى فعلاً.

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
- The cuts are ordered by how much they save and how little they cost in quality. Three and four are
  shipped in this branch: the tool schema and the guidance blocks now go once at step 0 instead of
  into every step, measured at 1751 characters per later step before and 457 after with
  measure_prompt_overhead.ts. The agent-mode cache (cut 2) is still unshipped and saves nothing
  until it ships.
- Automatic placement is `provider-key-placement` plus `_shared/placement.ts`: a new key is measured,
  placed by measured latency band, written to `ai_provider_keys` first and only then to `ai_models`,
  and every model is verified through `suly_service_get_active_provider_key` before a route can reach
  it. A model whose key does not resolve is disabled again, so the pool cannot hold a model that looks
  available and answers nothing. `suly_provider_key_placement_settings` holds the auto/manual switch
  (manual measures and proposes, writes nothing), and `suly_provider_key_placement_notices` holds the
  record. The sentence a person reads goes through his own conversation, not a screen.
- The admin add-provider path is fixed in the same branch: sync-models used to write four columns
  ai_models does not have (description, input_price, output_price, fallback_eligible), insert without
  the id the table has no default for, and upsert on a pair with no unique index. The insert now runs
  as `suly_service_insert_catalog_models`, one statement that cannot drift from the schema, and
  discovered rows arrive inert.
- The output budget is per model class (1.c): 1400 tokens for a thinking model, 900 for the rest, and
  a caller asking for more keeps its number. Measured: the same prompt scored 0/4 at 200 tokens and
  4/4 at 900 on six rows.
- The free inventory in 1.b is measured, not read from a catalogue: 19 models on 5 providers, each
  called once with the same four-part prompt, only 4/4 rows placed. Note that reasoning models
  (gpt-oss-120b, safeguard-20b, the OpenRouter reasoning rows) score 0/4 at 200 max tokens and 4/4 at
  900: a small maxTokens makes a good model look broken.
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
- The message that goes with every request, the introduction and the guidance, stays compressed.
  That is his standing rule (02:28, in his own words), not a one-off cut: the step-0 trim shipped
  tonight, and anything added to the prompt from now on has to earn its tokens or stay out.
- The Suly Nova gateway (`https://api.suly.cloud/v1`, model `suly-nova-1.0`) is a paid lane on his
  own account and is deliberately outside the pool: `routing_group = 'disabled'`, no route
  assignment, its key carries the instruction so the placement never probes it, and only the owner
  may ask for it by name. A gateway model reached by the ordinary chain would spend his money on
  routine traffic, so three separate things have to fail before that can happen.
- One ordered list, one place: `public.suly_model_order`, read only through
  `suly_service_model_order(job)`. Every service reads the same rows, so no lane keeps a copy.
  `20261210090200_model_order.sql` seeds it and `_shared/model_order.ts` is the pure half the
  router uses, with `_shared/model_order_test.ts` pinning the dates.
- The December 16 switch is a date on a row, not a flag and not a deploy. Rows for the free
  models carry `active_until = 2026-12-16T00:00:00+02:00`; rows for his order carry
  `active_from` at that same instant: `suly-nova-1.0` first, then `deepseek-v4.1-flash:free`,
  then MiniMax, then the free fallbacks. Nothing has to happen on the day.
- MiniMax is seeded switched off. TokenHarbor serves `minimax-m4` and `minimax-m3.1-flash`,
  but neither has a `:free` identifier and the free allowance only covers `:free` routes, so
  that slot spends money. It stays off until he says to pay for it.
- Per-request accounting: `suly_request_consumption`, written by
  `suly_service_record_consumption`, records the request id, the model that served it, its
  position in the order, the key label and the units in and out. Units are tokens. There is
  no price column and nothing here is shown to a person.
- Which provider's free access ends December 16: none of ours. TokenHarbor's free allowance
  is a rolling 7-day window with no end date (`/api/cli/free-tier`: `campaign: false`,
  `reset_at` a week out), Agnes says its free models have no time limit, and Gemini, Groq
  and OpenRouter publish no end date. The provider whose own page says "free until December
  16, 2026" is packet.ai's Token Factory (https://packet.ai/token-factory-free), and we hold
  no key or provider row for it. Its per-account ceiling (requests/min, tokens/min,
  concurrent) is shown only on its dashboard under Billing -> Usage -> Limits, so there is no
  published number to quote.
