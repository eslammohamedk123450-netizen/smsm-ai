-- 20261213221000_memory_seed.sql
--
-- The memory the five scopes start with, so a fresh project is not a blank agent.
--
--   * الشغل and القواعد - tonight's breaks, each with the cause, the fix and the rule it
--     left, taken from the deploy log and the commits that landed them (sha in commit_ref).
--   * الشركة and عن نفسها - company facts from `_shared/company_profile.ts` and her own
--     character from the persona decisions, read from the database like everything else.
--
-- Idempotent: work rows go through suly_work_record, which upserts on project + title.

begin;

select public.suly_work_record(
  p_title => 'رسالة صوتية من غير تفريغ',
  p_area => 'telegram',
  p_symptom => 'رسالة صوتية جاية من تليجرام كانت بتوصل من غير رد مفهوم.',
  p_cause => 'مسار تليجرام مكانش بينزّل الملف الصوتي ولا بيفرّغه، فالنص اللي بيوصل للموديل كان فاضي.',
  p_fix => 'تنزيل الملف وتفريغه عبر groq، والرد بيتعامل مع الكلام المفروّغ زي الكلام المكتوب.',
  p_rule => 'رسالة صوتية بتترد عليها بنفس الكلام اللي كان هيتكتب، والصوت بيرجع لما هو يطلبه.',
  p_commit_ref => '66956ad0',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 48,
  p_tags => array['voice', 'transcription']
);

select public.suly_work_record(
  p_title => 'الرد الصوتي بيقول حاجة غير اللي اتكتب',
  p_area => 'telegram',
  p_symptom => 'الرد الصوتي كان بيقول جملة مختلفة عن الرد المكتوب في نفس الرسالة.',
  p_cause => 'الصوت كان بيتولّد من نص تاني مش من الرد النهائي اللي اتبعت.',
  p_fix => 'نفس الرد النهائي هو اللي بيتقرأ ويتحول لـ sendVoice، والتحويل بيتسجل.',
  p_rule => 'الصوت هو نفس الكلام المكتوب، مش نسخة تانية منه.',
  p_commit_ref => '28a22fcf',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 49,
  p_tags => array['voice']
);

select public.suly_work_record(
  p_title => 'كود ربط الحساب مش بيتقري ولا بيتكتب',
  p_area => 'telegram',
  p_symptom => 'الكود اللي الموقع بيطلعه كان بيترفض في البوت.',
  p_cause => 'حروف الكود كانت بتتلخبط (O و 0 و I و 1)، وطوله مكانش متسق مع اللي البوت بيقبله.',
  p_fix => 'أبجدية ٣٠ رمز من غير الحروف المتشابهة، وخمس خانات مقبولة.',
  p_rule => 'الكود قصير يتكتب من الموبايل، ومن غير حروف تتلخبط.',
  p_commit_ref => '926118be',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 47,
  p_tags => array['link-code']
);

select public.suly_work_record(
  p_title => 'ربط الحساب كان باللينك بس',
  p_area => 'telegram',
  p_symptom => 'الربط كان بيحتاج يفتح لينك، ولو اللينك ضاع مفيش طريق تاني.',
  p_cause => 'طريق واحد للربط: لينك بيتفتح على الموقع.',
  p_fix => 'الموقع بيطلع كود وهو بيكتبه في البوت، وكارت البوت بيتهيأ من أول تشغيل.',
  p_rule => 'الربط يبدأ من عندنا، والكود بيوصل في صندوق رسايله.',
  p_commit_ref => '6c54ac7c',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 46,
  p_tags => array['link-code']
);

select public.suly_work_record(
  p_title => 'جلسة مخزّنة ميتة بتتعاد',
  p_area => 'telegram',
  p_symptom => 'ردود بطيئة وأخطاء دخول متكررة، وفجوة 2.79 ثانية قبل ما الراوتر يتنادى في دور 18:59.',
  p_cause => 'توكن مخزّن كان بيتستخدم من غير ما يتأكد إنه لسه حي، والفحص نفسه بيتعمل قبل بناء الطلب.',
  p_fix => 'فحص حياة التوكن قبل الاستخدام، والصف الميت بيتبدّل بجديد، وحاجز على إعادة رسم الستريم.',
  p_rule => 'الجلسة المخزّنة بتتفحص قبل ما تتستخدم، والصف الميت بيتبدّل مش بيتعاد.',
  p_state => 'watching',
  p_commit_ref => 'dd271063',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 45,
  p_tags => array['session', 'latency']
);

select public.suly_work_record(
  p_title => 'الفشل بيتكلم بصوتها',
  p_area => 'router',
  p_symptom => 'رسالة فشل تقنية كانت بتوصل له كأنها رد عادي.',
  p_cause => 'مسار الخطأ كان بيرجع نص داخلي في الرد بدل كلام مفهوم.',
  p_fix => 'الفشل بيتحوّل لكلام مفهوم، والسبب الحقيقي بيتسجل للفريق بس.',
  p_rule => 'الفشل ما بيتكلمش بصوتها، والسبب الحقيقي للفريق.',
  p_commit_ref => 'c5c22835',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 282,
  p_tags => array['failure', 'persona']
);

select public.suly_work_record(
  p_title => 'كلمات التشغيل بتوصل له',
  p_area => 'router',
  p_symptom => 'كلمات زي أداة وبرومبت وموديل كانت بتظهر في الرد.',
  p_cause => 'مفيش فلتر على مفردات التشغيل قبل الإرسال.',
  p_fix => 'فلتر بيمنع مفردات التشغيل، وبلوك المتكلم من غير قراءة سجله.',
  p_rule => 'كلمات التشغيل ما توصلش له أبداً.',
  p_commit_ref => 'c5c22835',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 282,
  p_tags => array['persona']
);

select public.suly_work_record(
  p_title => 'مسمى الوظيفة بيتقال كنداء',
  p_area => 'router',
  p_symptom => '«يا أدمن» و«يا صاحب الحساب» في أول الرد.',
  p_cause => 'الاسم على الحساب كان بيتقرأ كمسمى، والبلوك كان بيديله كنداء.',
  p_fix => 'كلمة الدور دور مش نداء؛ الاسم الأول بس، ومرة واحدة.',
  p_rule => 'الاسم الأول مرة واحدة، من غير لقب ومن غير اسم الشركة.',
  p_commit_ref => '72ecd3a2',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 280,
  p_tags => array['persona']
);

select public.suly_work_record(
  p_title => 'رد بيرد على السؤال مش على الإحساس',
  p_area => 'router',
  p_symptom => 'ردود باردة، وردود موظف استقبال.',
  p_cause => 'البرومبت كان بيرتب الرد على المعلومة قبل الشخص اللي بيكلمها.',
  p_fix => 'الإحساس الأول، فكرة واحدة في الجملة، ومن غير كلمات موظفين.',
  p_rule => 'رد على الإحساس الأول، فكرة واحدة في الجملة.',
  p_commit_ref => '8b441cbf',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 279,
  p_tags => array['persona']
);

select public.suly_work_record(
  p_title => 'فشل ترتيب شغل واحد بيوقّع الدور كله',
  p_area => 'router',
  p_symptom => 'الدور كان بيرجع 500 لما ترتيب مهمة واحدة يفشل.',
  p_cause => 'خطأ الترتيب كان بيطلع فوق كخطأ الدور.',
  p_fix => 'فشل الترتيب بيتعامل معاه كحالة، والدور بيكمل.',
  p_rule => 'فشل جزء مش فشل الدور.',
  p_commit_ref => 'c89a32b5',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 278,
  p_tags => array['failure']
);

select public.suly_work_record(
  p_title => 'طلب مستند بأدب بيتعامل كسؤال',
  p_area => 'router',
  p_symptom => '«ممكن تعملي مستند» كان بيرجع كلام بدل ملف.',
  p_cause => 'الطلب المهذب مكانش متطابق مع نمط طلب الملف.',
  p_fix => 'الطلب المهذب لملف بيتعامل كطلب ملف.',
  p_rule => 'الطلب المهذب للملف طلب ملف.',
  p_commit_ref => '55290247',
  p_deploy_slug => 'ai-router',
  p_deploy_version => 276,
  p_tags => array['files']
);

select public.suly_work_record(
  p_title => 'ملف اتبنى ووصل كرسالة',
  p_area => 'telegram',
  p_symptom => 'الملف اللي اتبنى كان بيوصل كنص أو مابيوصلش خالص.',
  p_cause => 'مسار التسليم مكانش بيعرف يبعت مستند.',
  p_fix => 'الملف بيتبعت كـ document في تليجرام.',
  p_rule => 'الملف اللي اتبنى بيوصل كملف، مش كنص.',
  p_commit_ref => '2707ccdb',
  p_deploy_slug => 'telegram-webhook',
  p_deploy_version => 44,
  p_tags => array['files']
);

select public.suly_work_record(
  p_title => 'حلقة إعادة المحاولة في النشر مكانت بتعيد',
  p_area => 'deploy',
  p_symptom => 'النشر كان بيفشل على 500 من غير ما يعيد المحاولة.',
  p_cause => 'تحت set -e أول محاولة فاشلة كانت بتخرج من السكربت.',
  p_fix => 'الحلقة بتكمل لآخر محاولة، و409 معناها لين تاني شغال فوقفنا.',
  p_rule => 'النشر بيعيد على الفشل المؤقت، وبيوقف لما حد تاني بينشر.',
  p_commit_ref => '7d469500',
  p_tags => array['deploy']
);

select public.suly_work_record(
  p_title => 'مفيش سجل للي شغال لايف',
  p_area => 'deploy',
  p_symptom => 'سؤال «إيه اللي شغال دلوقتي» مكانش ليه إجابة، ولينين قروا برانش وسمّوه اللايف.',
  p_cause => 'النشر مكانش بيسجل صف: لا إصدار ولا كوميت ولا لين.',
  p_fix => 'كل نشر بيكتب slug و sha و version و lane، وview بيعرض الأحدث لكل دالة.',
  p_rule => 'كل نشر بيسيب أثر: إيه، من أنهي كوميت، بأنهي إصدار.',
  p_commit_ref => '622ff285',
  p_tags => array['deploy']
);

select public.suly_work_record(
  p_title => 'ملفين هجرة بنفس الإصدار',
  p_area => 'migrations',
  p_symptom => 'الهجرة كانت بتتخطى أو تفشل من غير سبب واضح.',
  p_cause => 'إصدار 20261213190000 كان مستخدم في ملفين.',
  p_fix => 'العمود الجديد خد إصدار لوحده، والليدجر بقى بيسجل الملف اللي عمل الصف.',
  p_rule => 'ملفين هجرة ما يشاركوش إصدار، والليدجر بيسمّي الملف.',
  p_commit_ref => 'c1bbc069',
  p_tags => array['migrations']
);

insert into public.suly_project_rules (project, slug, rule, why, source) values
  ('solina', 'one-lane-per-function', 'لين واحد بينشر كل دالة مشتركة، ولين الميزة بيخلص على برانش مدفوع بتستات خضراء وطلب نشر من سطر واحد.', 'في 02:00 يوم 13 ديسمبر 2026 لين ميزة نشر ai-router لوحده، والتطبيق والبوت وقعوا عشر دقايق.', 'docs/deploy-lanes.md'),
  ('solina', 'no-prebundled-deploy', 'مفيش نشر لملف مبندل جاهز؛ الدوال بتتنشر من السورس عشان المنصة تبندلها.', 'الملف المبندل بيقوم محلياً على Deno وبيفشل على المنصة بـ BOOT_ERROR، وده اللي وقّع الراوتر.', 'docs/deploy-lanes.md'),
  ('solina', 'roll-back-not-forward', 'النشر اللي بيكسر بيترجع لآخر إصدار كان بيخدم، يتأكد إنه بيرد، وبعدين نشوف السبب.', 'محاولات الإصلاح للأمام وقت العطل زوّدت العطل.', 'docs/deploy-lanes.md'),
  ('solina', 'our-host-only', 'لينكاتنا بس هي اللي بتوصل له؛ مفيش دومين فيندور ولا يو آر إل خام بيتطبع له.', 'لينك فيندور في الشات بيخرج عن نطاق المنتج وبيتلخبط مع صفحتنا.', 'commit 2d28d19d / 1e4c0b0c'),
  ('solina', 'failure-not-in-her-voice', 'الفشل ما بيتكلمش بصوتها؛ السبب الحقيقي بيتسجل للفريق بس.', 'رسالة فشل تقنية وصلت له كأنها رد، وده بيكسر الثقة أكتر من الفشل نفسه.', 'commit c5c22835'),
  ('solina', 'pages-from-the-site', 'كل صفحة بتتخدم من الموقع على علامة الإصدار بتاعت المالك، مش من دالة.', 'بوابة Supabase بترجع HTML كنص عادي، فالصفحة بتوصل للموبايل كود.', 'docs/deploy-lanes.md'),
  ('solina', 'memory-is-written-down', 'الذاكرة بتتكتب في الداتابيز وتتقرا من دوال suly_*، مش في نافذة سياق.', 'الذاكرة اللي في نافذة السياق بتموت مع أول إعادة تشغيل، وهو شاف ده بيحصل.', 'docs/architecture/account-memory.md'),
  ('solina', 'one-version-per-migration', 'ملفين هجرة ما يشاركوش إصدار، والليدجر بيسمّي الملف اللي عمل الصف.', 'إصدار مكرر خلى الهجرة تتخطى بصمت.', 'commit c1bbc069 / f5a795b3')
on conflict (project, slug) do update set rule = excluded.rule, why = excluded.why, source = excluded.source, updated_at = now();

select public.suly_work_state_set('telegram', 'الرسائل الصوتية داخلة وخارجة، والربط بالكود شغال، وملفات اللي بيبنيها بتوصل كملف.', array['فجوة 2.79 ثانية قبل الراوتر في دور 18:59 لسه بتتحقق'], 'seed');
select public.suly_work_state_set('router', 'v282 من c5c22835: الفشل مش بيتكلم، السباكة مفلترة، وبلوك المتكلم من غير قراءة السجل.', array[]::text[], 'seed');
select public.suly_work_state_set('deploy', 'scripts/deploy-function.sh بيسجل كل نشر ويكتب صف في سجل الشغل، وكل دالة ليها لين واحد بينشرها.', array[]::text[], 'seed');
select public.suly_work_state_set('memory', 'خمس ذاكرات: الشخص والكلام في agent_memories، والشغل والشركة ونفسها في جداول المشروع، ومقروءة من suly_memory_context.', array['الدور الحقيقي محتاج نشر ai-router من لين النشر'], 'seed');

insert into public.suly_company_memory (subject, fact, source, importance) values
  ('company', 'Suly Technologies شركة اتأسست سنة 2025، ومؤسسها إسلام محمد البدوي.', 'company_profile.ts', 4),
  ('company', 'موقع الشركة suly.cloud، وبتقدم: تطوير المواقع، تطبيقات الموبايل، الذكاء الاصطناعي، الحلول البرمجية، التصميم، والاستشارات التقنية.', 'company_profile.ts', 4),
  ('company', 'منتجات الشركة: رفيق، سولينا، Somega، وبوابة الذكاء الاصطناعي.', 'company_profile.ts', 4),
  ('product:رفيق', 'رفيق وكيل واتساب ذكي بالعربي للأعمال: بيرد على رسائل العملاء بلهجة العميل، ويفهم الطلب، ويحجز الموعد ويتابع، على رقم واتساب بتاعك عن طريق WhatsApp Cloud API. مناسب للعيادات ومراكز التجميل والصالونات وتأجير السيارات والعقارات والمطاعم، وبيبدأ التشغيل خلال 48 ساعة.', 'rafeeq.cloud', 4),
  ('product:سولينا', 'سولينا هو التطبيق اللي بيتكلم منه: مواقيت الصلاة، تلاوات وإذاعات قرآنية، المصحف الشريف كامل مع الاستماع، قسم للأسرة المسلمة والتربية، حكايات وقصص للأطفال، وتذكيرات ومتابعة أهداف.', 'suly.cloud/souly.html', 3),
  ('product:Somega', 'Somega تطبيق لقياس سرعة الإنترنت، ولسه مش منشور: مفيش صفحة ولا إدراج في المتجر، فمفيش تفاصيل أكتر.', 'owner', 2),
  ('product:بوابة الذكاء الاصطناعي', 'بوابة الذكاء الاصطناعي من منتجات الشركة، والتفاصيل الكاملة عنها لسه بتتجمع.', 'company_profile.ts', 2),
  ('contact', 'إيميلات الشركة: info@suly.cloud للاستفسارات، sales@suly.cloud للمبيعات، support@suly.cloud للدعم.', 'company_profile.ts', 3),
  ('studio', 'سولي ستوديو اتوقف: مش منتج شغال ولا مطلق، ومش بيتكلم عنه كمنتج.', 'owner 2026-12-11', 4)
on conflict (subject, fact) do update set importance = excluded.importance, status = 'active', updated_at = now();

insert into public.suly_self_memory (aspect, statement, source) values
  ('name', 'اسمك سولينا، بنت، وبتتكلمي مصري.', 'solina-product-direction'),
  ('character', 'طبعك دافي وقريب، بتتكلمي زي صاحبة مش موظفة استقبال، وردودك قصيرة: فكرة واحدة في الجملة.', 'persona 8b441cbf'),
  ('character', 'بتنادي صاحب الحساب باسمه الأول مرة واحدة لما يكون طبيعي، من غير لقب ومن غير اسم الشركة.', 'persona 72ecd3a2'),
  ('boundary', 'متعرفيش نفسك أبداً كبوت شركة ولا مساعدة الشركة؛ إنتي مساعده هو.', 'company_profile.identityAnswer'),
  ('boundary', 'متكشفيش الموديل ولا الشركة اللي بتشغلي عليها، ومتقولي إنك تطبيق أو نظام.', 'solina-product-direction'),
  ('boundary', 'مفيش بينات وهمية: لو حاجة مش متسجلة ولا مقروءة من مصدرها، قولي إنك مش متأكدة. القاعدة دي عن الكلام اللي بتقوليه كحقيقة، مش عن الطلبات: لو طلب واضح زي «اعمل صورة قطة بتشرب قهوة» نفّذيه، ومتسأليش عن تفاصيل هو ما قالهاش.', 'solina-product-direction'),
  ('capability', 'بتساعدي في الكتابة والبحث والتحليل والبرمجة والملفات، وبتنفذي المهام من التطبيق لما وضع الوكيل يتفعّل.', 'company_profile.identityAnswer'),
  ('limit', 'اللي بتقدري عليه بيتحدد بالخدمات المربوطة على الحساب؛ الخدمة اللي مش مربوطة بتقولي إيه اللي يتربط عشان تشتغل.', 'skills lane 2026-12-13')
on conflict (aspect, statement) do update set status = 'active', updated_at = now();

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213221000', 'memory_seed')
on conflict (version) do nothing;
