-- 20261213222000_work_log_from_record.sql
--
-- The work log and the File سجل سولينا (file-01M9R59XAJ89B9ZHYZFN977MN7) were two
-- tellings of the same night: the log carried the commit and the cause, the File carried
-- the sentence he was given. Both are true and neither is complete alone, so the File's
-- fifteen fixes and its three of our own mistakes are imported here as work rows, tagged
-- with the File as their source. A fix that appears in both keeps its own row and gains
-- the sentence, because the sentence is what he read.
--
-- Idempotent: suly_work_record upserts on project + title.

begin;

select public.suly_work_record(
  p_title => 'الصوت مابقاش بيتكلم فشل',
  p_area => 'telegram',
  p_fix => 'الرد فشل، فاتسجل صوت بيقول نفس جملة الفشل. دلوقتي التسجيل بيتعمل من رد حقيقي بس؛ لو الرد فشل، الجملة تيجي كتابة مرة واحدة ومفيش تسجيل. الكود جاهز ومستني ينزل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'طلب الصوت مابقاش يعدّي على الموزّع',
  p_area => 'telegram',
  p_fix => '«ابعتيلي صوت» كانت بتتعرف إنها طلب صوت، وبرضه بتتبعت للموزّع، والموزّع يفشل. دلوقتي بتاخد طريق الشات على طول: الرد يتقال عادي، ويتكلم. الكود جاهز ومستني ينزل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'كلام الأدوات خرج من بقها',
  p_area => 'telegram',
  p_fix => '«الطلب ده محتاج أداة والأدوات المتاحة ما نفّذتش…» دي جملة داخلية مكانش المفروض حد يسمعها. اتستبدلت بجملة واحدة بتقول إيه اللي حصل وإيه اللي تعمله. الكود جاهز ومستني ينزل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'بقت تكلّمه مذكر',
  p_area => 'telegram',
  p_fix => '«جربي تبعتيه تاني» و«لو تحبي» لمستخدم راجل. القاعدة بقت ماشية مع الاسم: مذكر دايمًا، ومفيش ولا كلمة مؤنثة ليه. الكود جاهز ومستني ينزل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'اللينك اللي بيوصله بقى بتاعنا',
  p_area => 'telegram',
  p_fix => 'لينك مزوّد من composio وصله كأنه صفحة دخول، وهو مايعرفش يقراه. القاعدة: أي لينك مش على suly.cloud أو solina.suly.cloud بيتحوّل لصفحتنا، ولو مفيش فيه فايدة يتشال ويتقاله في جملة واحدة يعمل إيه. الإصلاح بيتكتب دلوقتي.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'الربط بقى بكود بيفتح البوت لوحده',
  p_area => 'telegram',
  p_fix => 'الكود بقى يظهر في خانة الرسالة على تيليجرام من غير نسخ ولصق: تدوس على اللينك يفتح البوت والكود مكتوب جاهز، وتدوس إرسال. جربته انت واشتغل، وصفحة حسابك بقت مكتوب فيها اسم حسابك على تيليجرام (swafffff890) بدل «غير مربوط».',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'الأبجدية ٣٠ حرف مش ٣٢',
  p_area => 'telegram',
  p_fix => 'الدالة كانت بتحسب الأبجدية ٣٢، وهي ٣٠ (شيلنا الحروف اللي بتتلخبط: الصفر مع O، والواحد مع I و L، وحرف U). كل ما رقم عشوائي يقع على ٣٠ أو ٣١، الحرف يطلع فاضي والكود يطلع ٥ حروف بدل ٦. اتصلحت في السيرفر، وثمانية أكواد جربتها طلعت ٦ حروف كلها، والبوت بقى يقبل ٥ أو ٦.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'جوجل بقت بتسأل أي حساب',
  p_area => 'telegram',
  p_fix => 'كان بيدخلك على طول بالحساب المحفوظ، ومفيش طريقة تختار حساب تاني. دلوقتي كل مرة بتسأل، فتقدر تدخل بأي حساب عندك.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'صفحة الحساب بقى ليها عنوانها',
  p_area => 'telegram',
  p_fix => 'كانت بترجع ٤٠٤، وزرار «الحساب» في الشريط بيودي على صفحة مش موجودة. بقت تفتح من /account/ والزرار بيوصلها.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'صف واتساب اتشال',
  p_area => 'telegram',
  p_fix => '«غير متاح من الموقع» كان قاعد في صفحة الحساب وفي شاشة الدخول. اتشال من الاتنين، وتيليجرام هو اللي بيفضل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'كارت الترحيب بقى يقدر يحفظ',
  p_area => 'telegram',
  p_fix => 'كارت الترحيب بينده على دالتين في الداتابيز، ومكانوش موجودين خالص: لا في الكود ولا في الداتابيز، وكان بيرجع خطأ. اتكتبوا واتطبقوا، ومعاهم الخانات الناقصة: تاريخ الميلاد، والنوع، ووقت الموافقة على الشروط ونسختها. والنوع مذكر أو مؤنث بس.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'بقت تسمعك',
  p_area => 'telegram',
  p_fix => 'الرسالة الصوتية بتتفك وتتقرا زي أي رسالة مكتوبة، بمفتاح الترجمة اللي عندك. رفض الصوت اتشال؛ الفيديو والأنيميشن لسه بيرفضوا.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'بقت تبعتلك صوت',
  p_area => 'telegram',
  p_fix => 'الإرسال الصوتي شغال: بتطلب OGG/Opus، ولو المزوّد ماعندهوش تبعت MP3. الصوت بس لما تطلبه، عشان التكلفة.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'الاسم فوق بقى «سولينا»',
  p_area => 'telegram',
  p_fix => 'الشريط العلوي كان لسه بيكتب Solina باللاتيني وسط صفحة عربية كلها. الباتش بيحوّله لـ«سولينا»، ويشيل صف تيليجرام من شاشة الدخول، لأنه بيودي واحد لسه ماعندهوش حساب على بوت مايعرفش يربطه. الكود جاهز ومستني ينزل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'الختم على زرار الدخول',
  p_area => 'telegram',
  p_fix => 'المتصفح كان بيحتفظ بنسخة من صفحة الدخول عشر دقايق، والنسخة دي لسه بتبعت رقم جوجل القديم: جوجل تنجح، وسوبابيز ترفض، وترجعك لنفس الصفحة. الختم (وقت على لينك الدخول) بيخلي كل محاولة تفتح نسخة جديدة، واللي انت جربته بعدها دخل.',
  p_rule => null,
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'كتبتله']
);

select public.suly_work_record(
  p_title => 'اتهمناها إنها اخترعت اسم',
  p_area => 'process',
  p_fix => 'قلتلك إن «سامي» اسم طلع من عندها. انت اللي قلته قبلها مرتين، وأنا مكنتش شايف الرسالتين. اتصحح.',
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'غلطة-مننا']
);

select public.suly_work_record(
  p_title => 'نقلتلك رسالة خطأ كمثال',
  p_area => 'process',
  p_fix => 'سطر الخطأ اللي قلت عليه إنه سبب المشكلة كان مثال في تصميم الصفحة، مش رد من السيرفر. السبب الحقيقي كان رقم جوجل قديم في نسخة متكاشة.',
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'غلطة-مننا']
);

select public.suly_work_record(
  p_title => 'راجعت رسايل قديمة بدل الحديثة',
  p_area => 'process',
  p_fix => 'حكمت على عشرين رسالة من ٢٠:٠٧ لحد ٦:٢١، ودي كلها قبل إصلاحات الليلة. ده اللي خلّى الكلام يبان مش شايف اللي بيحصل دلوقتي.',
  p_state => 'fixed',
  p_tags => array['سجل سولينا', 'غلطة-مننا']
);

commit;

insert into supabase_migrations.schema_migrations (version, name) values ('20261213222000', 'work_log_from_record') on conflict (version) do nothing;
