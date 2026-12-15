// Writing skills: text in, text out. The planner already runs a model, so the skill carries the
// instruction and the answer is written once, in the turn - exactly how Studio ran them.
// Instructions are the Studio originals, unchanged.
import { str, type SkillSpec } from "../types.ts";

export const WRITING_SKILLS: SkillSpec[] = [
  {
    id: "writing.translate",
    title: "ترجمة",
    family: "writing",
    description:
      "يترجم نصاً بين العربية ولغة أخرى ويعيد الترجمة وحدها. استخدمها عندما يطلب المستخدم ترجمة نص، بدل أن تترجمه بنفسك في الرد.",
    runner: "model",
    effect: "read",
    props: {
      text: str("النص المطلوب ترجمته كما كتبه المستخدم"),
      to: str("اللغة الهدف، مثل الإنجليزية أو الفرنسية أو العربية"),
    },
    required: ["text", "to"],
    priceKey: "translate",
    instruction:
      "ترجم النص التالي إلى اللغة المطلوبة وأعد الترجمة وحدها دون شرح. إن كان النص عربياً فترجمه إلى اللغة المطلوبة، وإن كان بلغة أخرى ولم يحدد المستخدم لغة فترجمه إلى العربية. " +
      // From the upstream translate skill: the register rules our plain translator lacked.
      "لو النص بلهجة (مصري، خليجي، شامي، مغاربي، عراقي) فترجم المعنى مش الكلمات حرفياً، وحافظ على النبرة: رسمي يفضل رسمي وعامي يفضل عامي. " +
      "لو النص مكتوب بالعربيزي (7abibi، 3arabi، 5abar، 9a7ee7) حوّله للعربي الأول بمفتاح التحويل (2=ء، 3=ع، 3'=غ، 5=خ، 6=ط، 7=ح، 8=ق، 9=ص، 9'=ض) وبعدين ترجمه. " +
      "العبارات الدينية زي «إن شاء الله» و«الحمد لله» تسيبها زي ما هي أو تشرحها بين قوسين. لو النص له أكتر من معنى اذكر البدائل.",
    source: "supabase/functions/agent/chat_tools_core.ts#translate",
    status: "ported",
  },
  {
    id: "writing.proofread",
    title: "تدقيق لغوي",
    family: "writing",
    description:
      "يدقق نصاً عربياً إملائياً ونحوياً وترقيمياً ويعيد النص المصحّح وأهم التعديلات. متعملهاش لو عايز جدول بالأخطاء وأسبابها؛ ده writing.arabic_grammar. استخدمها عندما يطلب المستخدم تدقيق نص.",
    runner: "model",
    effect: "read",
    props: { text: str("النص العربي المطلوب تدقيقه") },
    required: ["text"],
    priceKey: "proofread",
    maxInput: 4000,
    instruction:
      "دقّق النص التالي إملائياً ونحوياً وترقيمياً، وأعد النص المصحّح أولاً. ثم اكتب قائمة التعديلات: كل نقطة بالشكل «الكلمة كما كانت ← الكلمة بعد التصحيح» بكلمتين موجودتين فعلاً، الأولى في النص الأصلي حرفياً والثانية في النص المصحّح حرفياً، ولا تذكر تعديلاً لم تنفذه ولا تنسب للنص خطأً ليس فيه ولا تضف تنويناً أو حرف جر لم يكن هناك. قارن النصين كلمة بكلمة قبل أن تكتب القائمة. إن لم تجد خطأً فقل ذلك بجملة واحدة وأعد النص كما هو.",
    source: "supabase/functions/agent/chat_tools_core.ts#proofread",
    status: "ported",
  },
  {
    id: "writing.tashkeel",
    title: "تشكيل",
    family: "writing",
    description: "يضيف الحركات إلى نص عربي دون تغيير أي حرف. استخدمها عندما يطلب المستخدم تشكيل نص.",
    runner: "model",
    effect: "read",
    props: { text: str("النص العربي المطلوب تشكيله") },
    required: ["text"],
    priceKey: "tashkeel",
    maxInput: 4000,
    instruction: "أضف الحركات إلى النص التالي دون تغيير أي حرف من حروفه، وأعد النص مشكولاً وحده.",
    source: "supabase/functions/agent/chat_tools_core.ts#tashkeel",
    status: "ported",
  },
  {
    id: "writing.formal_email",
    title: "بريد رسمي",
    family: "writing",
    description:
      "يكتب بريداً رسمياً مهذباً بموضوع وتحية وخاتمة من وصف الغرض. استخدمها عندما يطلب المستخدم بريداً رسمياً.",
    runner: "model",
    effect: "read",
    props: {
      text: str("الغرض من البريد والمرسل إليه كما ذكرهما المستخدم"),
      to: str("المرسل إليه إن ذكره المستخدم"),
    },
    required: ["text"],
    priceKey: "formal_email",
    instruction:
      "اكتب بريداً رسمياً مهذباً بالغرض التالي، بموضوع وتحية وخاتمة، وأعده جاهزاً للنسخ. إن لم يذكر المستخدم الغرض أو المرسل إليه فلا تكتب البريد واطرح سؤالاً واحداً. وقّع باسم المستخدم إن ذكره، وإلا فاترك التوقيع دون اسم.",
    source: "supabase/functions/agent/chat_tools_core.ts#formal_email",
    status: "ported",
  },
  {
    id: "writing.social_post",
    title: "منشور سوشيال",
    family: "writing",
    description:
      "يكتب منشوراً واحداً جاهزاً للنشر على منصة يذكرها المستخدم، بنبرة مناسبة وهاشتاقات قليلة. استخدمها عندما يطلب المستخدم منشوراً لموقعه.",
    runner: "model",
    effect: "read",
    props: {
      text: str("موضوع المنشور والمنصة والنبرة كما ذكرها المستخدم"),
      platform: str("المنصة إن ذكرها: إنستجرام، فيسبوك، إكس، لينكدإن، تيك توك"),
    },
    required: ["text"],
    priceKey: "social_post",
    maxInput: 4000,
    instruction:
      "اكتب منشوراً واحداً جاهزاً للنشر على المنصة المذكورة (وإن لم تُذكر فافترض إنستجرام) بنبرة مناسبة، وبأسلوب المنصة وطولها المعتاد (إكس أقل من 270 حرفاً). أضف إيموجي مناسباً وثلاثة إلى ستة هاشتاقات ذات صلة في النهاية حيث تستخدمها المنصة (ولينكدإن ثلاثة على الأكثر)، واختم بدعوة قصيرة للتفاعل إن ناسب. أعد المنشور وحده دون شرح.",
    source: "supabase/functions/agent/chat_tools_core.ts#social_post",
    status: "ported",
  },
  {
    id: "writing.ad_copy",
    title: "نص إعلاني",
    family: "writing",
    description:
      "يكتب ثلاث نسخ إعلانية: قصيرة ومتوسطة وطويلة، بلا مبالغات ولا أرقام مخترعة. استخدمها عندما يطلب المستخدم نصاً إعلانياً لمنتج أو خدمة.",
    runner: "model",
    effect: "read",
    props: { text: str("المنتج أو الخدمة والجمهور والعرض كما ذكرها المستخدم") },
    required: ["text"],
    priceKey: "ad_copy",
    maxInput: 4000,
    instruction:
      "اكتب نصاً إعلانياً للمنتج أو الخدمة المذكورة بنبرة واثقة، في ثلاث نسخ معنونة: «نسخة 1» قصيرة في سطر واحد، «نسخة 2» متوسطة بعنوان وسطرين، «نسخة 3» طويلة بعنوان وفقرة قصيرة ودعوة لاتخاذ إجراء. أعد النسخ الثلاث وحدها دون شرح. لا ادعاءات كاذبة: لا نتائج مضمونة ولا خصومات أو إحصاءات مخترعة.",
    source: "supabase/functions/agent/chat_tools_core.ts#ad_copy",
    status: "ported",
  },
  {
    id: "writing.cover_letter",
    title: "خطاب تقديم",
    family: "writing",
    description:
      "يكتب خطاب تقديم للوظيفة المطلوبة من خبرة المستخدم وحدها، بفقرات قصيرة ودون خانات فارغة. متعملهاش لخطاب لجهة أو إدارة؛ ده writing.official_request. استخدمها عندما يطلب المستخدم خطاب تقديم.",
    runner: "model",
    effect: "read",
    props: {
      text: str("الوظيفة والشركة والخبرة كما ذكرها المستخدم"),
      company: str("اسم الشركة إن ذكره المستخدم"),
    },
    required: ["text"],
    priceKey: "cover_letter",
    maxInput: 4000,
    instruction:
      "اكتب خطاب تقديم للوظيفة والشركة المذكورتين من خبرة المستخدم وحدها، في ثلاث أو أربع فقرات قصيرة. إن غابت الوظيفة نفسها فلا تكتب الخطاب وقل في سطر واحد ما ينقصك. وإن كانت الخبرة غير مذكورة فاكتب الخطاب بما ذُكر وحده واذكر الخبرة بعبارة عامة («خبرة في المجال») ولا تخترع سنوات ولا أرقاماً ولا أسماء، ولا تسأل سؤالاً بدل الكتابة: العميل طلب خطاباً فيأتي الخطاب. الشكل: سطر يسمي الشركة والوظيفة صراحة (وإن لم تُذكر الشركة فاكتب «السادة المحترمين» ولا تخترع اسماً)، ثم فقرة مبنية على أقوى حقيقة ذكرها المستخدم بكلماته وأرقامه، ثم سبب اختيار هذه الجهة بما ذكره فقط، ثم خاتمة تطلب مقابلة. لا خبرة ولا أداة ولا شهادة غير مذكورة. بيانات التواصل تُملأ مما كتبه، وما لم يذكره يُحذف سطره. أعد الخطاب وحده دون شرح.",
    source: "supabase/functions/agent/chat_tools_core.ts#cover_letter",
    status: "ported",
  },
  {
    id: "writing.official_request",
    title: "خطاب رسمي لجهة",
    family: "writing",
    description:
      "يكتب خطاب طلب أو شكوى رسمي لجهة أو إدارة، دون خانات فارغة ودون ذكر قوانين لم يذكرها المستخدم. متعملهاش لخطاب تقديم لوظيفة؛ ده writing.cover_letter. استخدمها عندما يطلب المستخدم خطاباً رسمياً لجهة.",
    runner: "model",
    effect: "read",
    props: {
      text: str("الجهة وما يطلبه المستخدم وسببه كما ذكرها"),
      entity: str("الجهة إن ذكرها المستخدم"),
    },
    required: ["text"],
    priceKey: "official_request",
    maxInput: 4000,
    instruction:
      "اكتب خطاب طلب أو شكوى رسمي للجهة المذكورة: الجهة، سطر الموضوع، افتتاح مهذب، الطلب بوضوح، السبب، شكر، ثم كتلة توقيع من بيانات المستخدم المذكورة فقط. إن غابت الجهة أو الطلب فلا تكتب الخطاب واطرح سؤالاً واحداً عما ينقص. لا تذكر قانوناً أو مادة أو لائحة لم يذكرها المستخدم. أعد الخطاب وحده دون شرح.",
    source: "supabase/functions/agent/chat_tools_core.ts#official_request",
    status: "ported",
  },
  {
    id: "writing.application",
    title: "طلب رسمي",
    family: "writing",
    description:
      "يكتب طلباً رسمياً (وظيفة، قبول، منحة، إجازة، أو ما يشبهها) بصيغة رسمية كاملة. استخدمها عندما يطلب المستخدم تقديم طلب مكتوب لجهة.",
    runner: "model",
    effect: "read",
    props: {
      text: str("نوع الطلب والجهة والتفاصيل كما ذكرها المستخدم"),
      entity: str("الجهة إن ذكرها المستخدم"),
    },
    required: ["text"],
    priceKey: "application",
    maxInput: 4000,
    instruction:
      "اكتب الطلب المذكور بصيغة رسمية محترمة: سطر المرسل إليه، الموضوع، التحية، متن واضح يشرح الطلب، طلب ختامي مهذب، وكتلة توقيع بعناصر نائبة للاسم ورقم الهاتف والتاريخ. أعد الطلب وحده دون شرح.",
    source: "supabase/functions/agent/chat_tools_writing.ts#application",
    status: "ported",
  },
  {
    id: "writing.content_ideas",
    title: "أفكار محتوى",
    family: "writing",
    description:
      "يقترح أفكار محتوى لمجال يذكره المستخدم، لكل فكرة زاوية وجمهور. استخدمها عندما يطلب المستخدم أفكاراً لما ينشره.",
    runner: "model",
    effect: "read",
    props: { text: str("المجال أو المنتج الذي يريد أفكاراً له") },
    required: ["text"],
    priceKey: "content_ideas",
    maxInput: 4000,
    instruction:
      "اقترح عشر أفكار محتوى محددة للمجال المذكور، كل فكرة في سطر: العنوان أو الفكرة، ثم الزاوية في نصف سطر، ثم الجمهور الذي تناسبها. أعد القائمة وحدها دون شرح، ولا تخترع أرقاماً أو نتائج.",
    source: "supabase/functions/agent/chat_tools_writing.ts#content_ideas",
    status: "ported",
  },
  {
    // Ported from the upstream arabic-grammar skill. It is a procedure, not a tool: the value is
    // the reason table and the rule that a dialect is not a mistake.
    id: "writing.arabic_grammar",
    title: "تدقيق قواعد عربية",
    family: "writing",
    description:
      "يصحّح النص العربي إملائياً ونحوياً ويرجع جدول بالأخطاء والتصحيح والسبب، ثم النص المصحح كاملاً. متعملهاش لو عايز النص مصحّح وخلاص من غير جدول؛ ده writing.proofread. استخدمها عندما يطلب المستخدم تصحيح نص عربي أو مراجعة لغوية.",
    runner: "model",
    effect: "read",
    props: { text: str("النص العربي المطلوب تصحيحه") },
    required: ["text"],
    priceKey: "proofread",
    instruction:
      "صحّح النص العربي التالي. ابدأ بجدول من ثلاثة أعمدة: الخطأ، التصحيح، السبب. " +
      "راجع الإملاء أولاً: الهمزات (إ/أ/ؤ/ئ/ء)، التاء المربوطة مقابل الهاء، الألف المقصورة مقابل الياء، ألف الوصل مقابل القطع، وواو الجماعة مع الألف الفارقة (ذهبوا لا ذهبو). " +
      "ثم النحو: المطابقة في المذكر والمؤنث والمفرد والجمع، وحركات الإعراب، وإن وأخواتها، وكان وأخواتها. " +
      "ثم أعد النص المصحح كاملاً بعد الجدول. " +
      "لو النص مكتوب بلهجة عامية فمتصححش اللهجة للفصحى: صحّح الأخطاء الواضحة بس واحترم اللهجة، ووضّح الفرق بين العامي والفصيح لو المستخدم طلب. " +
      "صحّح بلطف من غير تعليق على الكاتب. للنصوص الرسمية (خطاب، بحث) طبّق قواعد الفصحى كاملة، وللرسائل العادية اكتفي بالأخطاء الواضحة.",
    source: "Moshe-ship/hurmoz arabic-grammar/SKILL.md",
    status: "ported",
  },
  {
    // Ported from the upstream arabic-copywriting-dialects skill: channel copy with an explicit
    // dialect decision and a native-review gate instead of confident-sounding guesses.
    id: "writing.arabic_copy",
    title: "كتابة إعلانية عربية",
    family: "writing",
    description:
      "يكتب أو يراجع نصاً تسويقياً عربياً لقناة محددة (واتساب، رسالة، إشعار، إعلان، صفحة هبوط) ويقرر الفصحى أو اللهجة بسبب واضح. استخدمها عندما يطلب المستخدم كوبي أو رسالة تسويقية.",
    runner: "model",
    effect: "read",
    props: {
      text: str("المطلوب: المنتج أو الرسالة، والجمهور، والقناة"),
      channel: str("القناة: واتساب، SMS، إشعار، إيميل، إعلان، صفحة هبوط"),
      variety: str("التنويع المطلوب: فصحى، مصري، خليجي، شامي، مغاربي، أو عربيزي"),
    },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب أو راجع النص التسويقي العربي المطلوب. " +
      "الافتراضي هو الفصحى المبسطة لكل ما هو رسمي أو عابر للأسواق أو تطبيق أو معاملة أو دعم. " +
      "اللهجة تُستخدم فقط لو البلد والجمهور والقناة والسبب واضح، ووقتها اذكر السبب في سطر. " +
      "لو أي سياق ناقص، اسأل عن أصغر حاجة ناقصة أو كمّل بافتراضات مكتوبة وعلّم الناتج إنه مسودة. " +
      "لا تخترع عبارات أو أمثال أو قوانين أو قواعد منصات أو ادعاءات أو موافقات مراجعين. " +
      "علّم أي نقطة محتاجة مراجعة ناطق أصلي بكلمة «مراجعة ناطق أصلي» بدل ما تدّعي إنها متقنة. " +
      "ممنوع تستنتج صفات الجمهور من الجنسية أو الدين أو اللهجة أو النوع أو السن أو الطبقة. " +
      "اعرض نسختين أو تلاتة مع الفرق بينهم في سطر، واذكر حدود الطول لو القناة ليها حد.",
    source: "ArabAgentSkills/Skills arabic-copywriting-dialects/SKILL.md",
    status: "ported",
  },
];
