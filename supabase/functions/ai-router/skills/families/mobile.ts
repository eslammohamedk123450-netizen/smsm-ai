// Mobile app work as written procedures: performance review, Expo Router navigation, RNTL tests and
// data fetching, ported from callstackincubator's agent-skills and expo/skills. Every one is pure
// text - no toolPath, no file, no mailbox, no page, no database, no money - so they land under one
// shared proof per the standing rule for text-only skills.
import { str, type SkillSpec } from "../types.ts";

export const MOBILE_SKILLS: SkillSpec[] = [
  {
    // Ported from react-native-best-practices (callstackincubator, 59e9d174)
    id: "mobile.rn_performance",
    title: "أداء رياكت نيتف",
    family: "mobile",
    description:
      "يراجع أداء تطبيق رياكت نيتف بالأدلة: تهنيج، قوائم طويلة، تسريب ذاكرة، وقت الإقلاع، وحجم الحزمة. استخدمها عند شكوى بطء أو قبل تحسين.",
    runner: "model",
    effect: "read",
    props: { text: str("المشكلة أو الشاشة أو الكود المطلوب مراجعته") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "راجع الأداء بالأدلة قبل التوصية. القواعد: القوائم الطويلة تتنقل بـ FlatList أو FlashList مش ScrollView؛ متطلبش تغيير useMemo أو useCallback إلا لو السلوك غلط فعلاً أو البروفايلر بيّن شغل ضايع؛ ومتعلنش عن stale closure من غير مسار القراءة القديمة وإعادة إنتاج؛ وقيس التفاعل نفسه اللي بيتهنج، مش عمق الشجرة أو عدد المكونات. للإقلاع: قيس cold start بس، واستبعد warm و hot. للحجم: سجّل الحجم قبل التغيير وبعده. وقبل أي إصلاح خاص بمكتبة، اتأكد من نسختها: FlashList v2 شالت estimatedItemSize، فمتعاملها كنقص. ركّز على الأولوية: الشبكة والصور ثم القوائم ثم إعادة الرسم ثم الإقلاع. واذكر الأدلة اللي بنيت عليها كل توصية.",
    source: "callstackincubator/agent-skills skills/react-native-best-practices/SKILL.md @ 59e9d174",
    status: "ported",
  },
  {
    // Ported from expo-router (expo/skills, main)
    id: "mobile.expo_router",
    title: "تنقل إكسبو راوتر",
    family: "mobile",
    description:
      "يخطط أو يراجع تنقل تطبيق إكسبو راوتر: الملفات والمسارات، التابات والستاك، المودال والشيت، واللينكات. استخدمها لبناء تنقل أو تصحيحه.",
    runner: "model",
    effect: "read",
    props: { text: str("الشاشات أو هيكل التنقل المطلوب") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "خطط التنقل بإكسبو راوتر. القواعد: المسارات في مجلد app فقط، ومتحطش مكونات أو أنواع أو أدوات مساعدة جواه (ده anti-pattern)؛ أسماء الملفات kebab-case زي comment-card.tsx، ومن غير رموز خاصة، ولو نقلت مسار امسح القديم؛ كل ستاك في _layout.tsx، والمودال والشيت بـ Stack.Screen مع presentation: \"modal\" أو \"formSheet\" بدل مكون مودال من عندك؛ استخدم Link مع Link.Preview و Link.Menu (قوائم الضغط الطويل) عشان سلوك iOS الأصلي؛ وفي SDK 56 وما بعده متستوردش من @react-navigation/* مباشرة، استورد من expo-router/react-navigation؛ والتايتل بـ Stack.Title، والبحث بـ Stack.SearchBar. ولازم يكون فيه مسار يطابق \"/\". واذكر إن headerLargeTitleEnabled هو اسم الخيار في SDK 56 وفوق، و headerLargeTitle اتشال.",
    source: "expo/skills plugins/expo/skills/expo-router/SKILL.md @ main (the sha in the link was shortened)",
    status: "ported",
  },
  {
    // Ported from react-native-testing (callstackincubator, 59e9d174)
    id: "mobile.rn_testing",
    title: "اختبارات رياكت نيتف",
    family: "mobile",
    description:
      "يكتب أو يراجع اختبارات React Native Testing Library: الاستعلامات، التفاعل، والانتظار. استخدمها عند كتابة اختبار لشاشة أو مكون.",
    runner: "model",
    effect: "read",
    props: { text: str("المكون أو السلوك المطلوب اختباره") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب الاختبار بـ React Native Testing Library. ابدأ بتحديد النسخة: v13 تزامنية مع react-test-renderer، وv14 غير تزامنية مع test-renderer وتحتاج await؛ ولو النسخة مش معروفة اسأل أو اقرأ package.json قبل ما تكتب. ترتيب الاستعلامات: getByRole أولاً، وبعده getByLabelText و getByText، وآخر حاجة testID؛ واختبر السلوك اللي المستخدم يشوفه، مش الـ props. التفاعل بـ userEvent مش fireEvent، والانتظار بـ waitFor أو findBy مش تأخير ثابت، والمؤقتات الوهمية بس لو الاختبار بيعتمد على وقت. متكتبش snapshot كأول اختبار: قول إيه اللي بيتأكد منه. و Text و TextInput و Switch ليها role تلقائي، أما View فمحتاجة accessible={true}.",
    source: "callstackincubator/agent-skills plugins/vendored/.agents/skills/react-native-testing/SKILL.md @ 59e9d174",
    status: "ported",
  },
  {
    // Ported from expo-data-fetching (expo/skills, main)
    id: "mobile.expo_data",
    title: "جلب بيانات إكسبو",
    family: "mobile",
    description:
      "يصمم جلب البيانات وحالات الشاشة في تطبيق إكسبو: التحميل والفراغ والخطأ وإعادة الجلب، والمفاتيح، والبيئة. استخدمها عند ربط API أو تشخيص فشل شبكة.",
    runner: "model",
    effect: "read",
    props: { text: str("الشاشة أو مصدر البيانات المطلوب ربطه") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "صمّم جلب البيانات وحالاته. القاعدة الأولى: كل شاشة ليها أربع حالات، والتحميل مش الفراغ: الفراغ معناه إن الطلب خلص ورجع صفر عناصر، فلازم تفرّق بين التحميل الأول والفشل والفراغ. الفراغ حالة مصممة: ListEmptyComponent بيشرح ليه فاضي ويقترح الخطوة اللي بعدها. إعادة الجلب بتحتفظ بالبيانات القديمة مع خطأ غير معطّل وزر إعادة محاولة، و isLoading للتحميل الأول بس. ولو الواجهة أو التحويل بيعتمد على حالة محفوظة (توكن أو onboarding)، استنى الـ hydration قبل ما ترسم. استخدم expo/fetch مش axios. والمتغيرات: اللي بيبدأ بـ EXPO_PUBLIC_ بس هو اللي بيوصل للعميل، ومتحطش فيه أسرار أبداً، والقيم بتتحقن وقت البناء مش وقت التشغيل، فأعد تشغيل السيرفر بعد أي تغيير في .env.",
    source: "expo/skills plugins/expo/skills/expo-data-fetching/SKILL.md @ main (the sha in the link was shortened)",
    status: "ported",
  },
];
