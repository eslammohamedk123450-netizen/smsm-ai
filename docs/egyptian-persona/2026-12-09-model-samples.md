# Egyptian persona layer: what each model actually answered

Run on 2026-12-09 against the live provider endpoint, temperature 0.7. Every answer below was measured with the same drift guard the router reports in its response metadata (`detectEgyptianDrift`).

The layer is 2561 characters (~800 tokens) added to every call.

## Results

| model | prompt | mode | verdict | dialect tokens / 100 words | فصحى words caught |
| --- | --- | --- | --- | --- | --- |
| gemini-3.5-flash-lite | greeting | bare | ok | 15.0 (20 words) | - |
| gemini-3.5-flash-lite | greeting | product | too short to judge | 0.0 (13 words) | - |
| gemini-3.5-flash-lite | greeting | persona | too short to judge | 18.8 (16 words) | - |
| gemini-3.5-flash-lite | technical | bare | ok | 5.5 (164 words) | - |
| gemini-3.5-flash-lite | technical | product | formal | 0.5 (205 words) | التي, لم, تستطيع, بينما, تأكد من |
| gemini-3.5-flash-lite | technical | persona | ok | 6.8 (103 words) | - |
| gemini-3.5-flash-lite | emotional | bare | ok | 7.9 (140 words) | - |
| gemini-3.5-flash-lite | emotional | product | formal | 0.9 (217 words) | التي, يمكنك, بإمكانك, عندما, قم بـ, خذ |
| gemini-3.5-flash-lite | emotional | persona | ok | 22.7 (44 words) | - |
| gemini-3.8-flash | greeting | bare | ok | 12.5 (24 words) | - |
| gemini-3.8-flash | greeting | product | too short to judge | 0.0 (15 words) | - |
| gemini-3.8-flash | greeting | persona | not reachable (503) | - | - |
| gemini-3.8-flash | technical | bare | not reachable (429) | - | - |

## The answers


### gemini-3.5-flash-lite


#### greeting

> ازيك يا صاحبي، عامل ايه النهاردة؟

**bare** (من غير أي system prompt (اللي التطبيق بيبعته في الشات العادي النهاردة)):

ازيك يا صاحبي! الحمد لله كله تمام، أنا بخير ورايق وجاهز لأي خدمة. 

إنت عامل ايه النهاردة؟ والأخبار معاك إيه؟

**product** (بـ system prompt المنتج زي ما بيتبعت فعلًا (identity_context.ts، مكتوب بالفصحى)):

أهلاً بك. أنا بخير وعملي يسير على ما يرام. كيف يمكنني مساعدتك اليوم؟

**persona** (نفس prompt المنتج + طبقة المصري في الآخر (اللي الراوتر بيعمله دلوقتي)):

الحمد لله كله تمام، وع السليم! قول لي، الشغل عامل إيه معاك النهاردة، ومحتاج نخلص إيه؟


#### technical

> الـ build بيفشل على السيرفر ومش عارف السبب، بيقولي module not found. أعمل ايه؟

**bare** (من غير أي system prompt (اللي التطبيق بيبعته في الشات العادي النهاردة)):

مشكلة `Module not found` أثناء الـ Build على السيرفر من أكتر المشاكل الشائعة، وعادةً بيكون سببها اختلاف بسيط بين جهازك (Local) والسيرفر (Production).

عشان تحل المشكلة دي، امشي على الخطوات دي بالترتيب:

### 1. اتأكد من حالة الحروف (Case Sensitivity) - **الأكثر شيوعاً**
* **المشكلة:** ويندوز وماك (جهازك) مش بيفرقوا بين الحروف الكبيرة والصغيرة (يعني `Button.js` هي هي `button.js`). لكن **السيرفر (غالباً Linux)** بيفرق جداً.
* **الحل:** بص على اسم الملف في رسالة الخطأ، واتأكد إن اسم الملف واستهلال الحروف في الـ Import مطابق تماماً لاسم الملف الحقيقي على جهازك.

### 2. احذف الـ Cache وأعد تثبيت الـ Packages
أحياناً الـ dependencies بتكون ناقصة على السيرفر. نفذ الكود ده على السيرفر:
```bash
# لو بتستخدم npm
rm -rf node_modules package-lock.json
npm install

# لو بتستخدم yarn
rm -rf node_modules yarn.lock
yarn install
```
*ملاحظة: لو مش متاح تدخل SSH على السيرفر، امسح الـ cache من لوحة التحكم الخاصة بالموقع (زي Vercel أو Netlify أو cPanel).*

### 3. مراجعة `dependencies` vs `devDependencies`
* **المشكلة:** لو الـ package اللي فيها المشكلة محطوطة بالغلط تحت `devDependencies` في ملف `package.json`، بعض السيرفرات مش بتثبتها أثناء الـ Build.
* **الحل:** انقل الـ package دي من `devDependencies` إلى `dependencies`.

### 4. اتأكد من مسارات الـ Imports (Paths)
* **المشكلة:** ممكن تكون بتستخدم مسارات نسبية زي `../../components/Button` والمسار ده مش مظبوط على السيرفر.
* **الحل:** لو بتستخدم Aliases (زي `@/components/Button`)، اتأكد إن ملفات الإعدادات زي `tsconfig.json` أو `jsconfig.json` أو `webpack

**product** (بـ system prompt المنتج زي ما بيتبعت فعلًا (identity_context.ts، مكتوب بالفصحى)):

خطأ `Module Not Found` أثناء الـ Build على السيرفر يعني أن أداة البناء لا تستطيع العثور على ملف أو مكتبة معينة يحتاجها الكود. إليك الخطوات الأساسية لحل هذه المشكلة مرتبة حسب الاحتمالية:

## 1. التأكد من تثبيت الحزم (Dependencies)
السبب الأكثر شيوعاً هو عدم تشغيل أمر تثبيت الحزم على السيرفر، أو وجود نقص في ملفات `node_modules`.
* تأكد من تنفيذ أمر التثبيت المناسب لمدير الحزم الخاص بك قبل الـ Build:
  * إذا كنت تستخدم npm: `npm install`
  * إذا كنت تستخدم yarn: `yarn install`
  * إذا كنت تستخدم pnpm: `pnpm install`

## 2. مطابقة مسارات وحالة أحرف الملفات (Case Sensitivity)
أنظمة التشغيل مثل Linux (التي تعمل عليها غالبية السيرفرات) تفرق بدقة بين الحروف الكبيرة والصغيرة (Case-Sensitive)، بينما قد تتغاضى أنظمة Windows أو macOS عن ذلك محلياً.
* تأكد من تطابق أسماء الملفات ومساراتها في جمل الاستيراد (`import` أو `require`) تماماً مع اسم الملف الفعلي على القرص، بما في ذلك الحروف الكبيرة والصغيرة.
* مثال: استيراد `import Component from './Component'` يختلف عن `./component` على سيرفر Linux وسيفشل الـ Build إذا لم يتطابق الاسم تماماً.

## 3. التحقق من ملفات `package.json`
* تأكد من أن المكتبة المفقودة مدرجة ضمن الـ `dependencies` وليست ضمن الـ `devDependencies` إذا كان السيرفر يقوم بـ Build في بيئة إنتاجية (`production`) تتجاهل `devDependencies`.
* تأكد من تحديث ملف `package-lock.json` أو `yarn.lock` ورفعه للسيرفر إن وجد.

## 4. مسارات الاستيراد النسبية (Relative Paths)
* تأكد من صحة المسارات النسبية (مثل استخدام `./` أو `../`)، وأن الملف المطلوب موجود فعلاً في المسار المحدد بعد رفع الملفات للسيرفر.

إذا استمر الخطأ، شاركني نص الرسالة بالكامل أو اسم المكتبة/الملف المفقود لتحديد السبب بدقة أكبر.

**persona** (نفس prompt المنتج + طبقة المصري في الآخر (اللي الراوتر بيعمله دلوقتي)):

المشكلة دي غالبًا بتبقى بسبب إن الـ package ناقصة في الـ dependencies أو مسار الفايل مش مظبوط. 

عشان تحلها بسرعة، امشي على الخطوات دي:

1. **اتاكد إن الموديول موجود في `package.json`:** بص في قسم `dependencies` أو `devDependencies` وشوف الموديول مكتوب ولا لأ. لو مش مكتوب، سيفه بالكوماند ده:
   ```bash
   npm installاسم_الموديول
   ```
2. **امسح الـ `node_modules` والـ cache واعمل install من جديد:** السيرفر أحياناً بيلخبط في الـ cache.
   ```bash
   rm -rf node_modules package-lock.json
   npm install
   ```
3. **راجع الحروف كبيتل وصمول (Case Sensitivity):** الويندوز والماك بيعدّوها، بس السيرفرات (اللي بتبقى Linux غالباً) بتدقق في أسماء الفايلات بالحرف. لو الموديول أو الفايل بتافك مكتوب `MyComponent` وانت مستدعيه `mycomponent`، السيرفر هيطلع `module not found`.
4. **اتاكد من مسار الـ import:** لو مستخدم مسارات نسبية زي `../../components/...`، اتاكد إن الفايل في مكانه الصح على السيرفر بعد الـ push.


#### emotional

> أنا تعبان ومضايق من الشغل الفترة دي وحاسس إني مش عارف أكمل.

**bare** (من غير أي system prompt (اللي التطبيق بيبعته في الشات العادي النهاردة)):

الف سلامة عليك، ومقدر جداً إحساسك ده.. اللي بتمر بيه ده طبيعي جداً ومؤذي جداً في نفس الوقت، وممكن أي حد يمر بفترة يحس فيها إن طاقته خلصت ومش قارد يحط رجله في الشغل تاني. الإحساس بالاحتراق الوظيفي (Burnout) ده حقيقي وصعب.

عشان نقدر نخفف الحمل ده سوا، محتاجين نفصل شوية:

1. **خد نفس عميق وافصل:** لو متاح ليك تاخد أجازة حتى لو يومين تفصل فيهم تماماً عن أي حاجة تخص الشغل، اعمل كده فوراً. محتاجة إعادة شحن.
2. **فضفض:** لو حابب تحكي لي إيه بالظبط اللي مضايقك في الشغل؟ هل هو الضغط، ولا التعامل مع مدير أو زملاء، ولا حاسس إن الشغل بقى روتيني وبلا فائدة، ولا إنت شايل مسؤوليات أكبر من طاقتك؟
3. **حط حدود:** هل الشغل بيتدخل في وقت راحتك وبيتك؟ يمكن محتاج تقفل إشعارات الشغل أول ما تخلص وقتك الرسمي.

أنا سامعك.. احكي لي إيه أكتر حاجة مأזماك النهاردة؟

**product** (بـ system prompt المنتج زي ما بيتبعت فعلًا (identity_context.ts، مكتوب بالفصحى)):

أقدر شعورك تماماً، وما تم تمر به حالياً طبيعي جداً خصوصاً عند تراكم ضغوط العمل واستمراره لفترة طويلة دون راحة كافية؛ هذا غالباً ما يؤدي إلى ما يُعرف بـ "الإراحت المهني" أو الاحتراق الوظيفي (Burnout).

من المهم أن تمنح نفسك مساحة لالتقاط أنفاسك. إليك بعض الخطوات البسيطة التي قد تساعدك على تخفيف هذا العبء تدريجياً:

## 1. التوقف المؤقت
حاول أخذ استراحة قصيرة، حتى لو كانت لفترات قصيرة خلال اليوم (مثل الابتعاد عن الشاشة، التنفس بعمق، أو المشي قليلاً). الابتعاد الذهني المؤقت يساعد الدماغ على استعادة طاقته.

## 2. تقييم المهام (ترتيب الأولويات)
عندما يكون الإنسان متعباً، تبدو كل المهام صعبة ومتساوية في الأهمية. حاول فصل المهام العاجلة والضرورية حقاً عن تلك التي يمكن تأجيلها أو تفويضها، ولا تقم بأكثر من شيء واحد في نفس الوقت.

## 3. وضع حدود واضحة
إذا كان بإمكانك تقليل العمل الإضافي أو التوقف عن التفكير في العمل بمجرد انتهاء ساعات الدوام الرسمي، فافعل ذلك فوراً. افصل تماماً بين وقت العمل ووقت الراحة.

## 4. التحدث مع شخص تثق به
مجرد البوح بما تشعر به لصديق مقرب، أو أحد أفراد عائلتك، أو زميل تثق به، يمكن أن يخفف كثيراً من ثقل الضغط النفسي.

إذا أردت، يمكننا أن نفكر معاً في طريقة لتنظيم مهامك القادمة أو جدولتها بطريقة تقلل من هذا الضغط، أو يمكنك ببساطة مشاركتي ما يزعجك أكثر في العمل لنفكر فيه بحيادية.خذ وقتك، وصحتك النفسية والجسدية دائماً هي الأهم.

**persona** (نفس prompt المنتج + طبقة المصري في الآخر (اللي الراوتر بيعمله دلوقتي)):

سلامتك يا سيدي، معلش، الفترة الصعبة دي بتعدي بس بتبقى متعبة قوي وهي شغالة. الشغل ساعات بيبقى بيضغط على الأعصاب ويحرق الدم بزيادة.

ارتاح شوية النهاردة وافصل دماغك خالص عن أي حاجة تخص الشغل. لو حابب تفضفض وتقولي إيه اللي مضايقك بالظبط أنا معاك.


### gemini-3.8-flash


#### greeting

> ازيك يا صاحبي، عامل ايه النهاردة؟

**bare** (من غير أي system prompt (اللي التطبيق بيبعته في الشات العادي النهاردة)):

الحمد لله يا غالي، كله تمام وبخير! تسلم على سؤالك. 

أنت عامل ايه وأخبارك ايه النهاردة؟ يا رب يكون يومك رايق وسعيد، طمني عليك!

**product** (بـ system prompt المنتج زي ما بيتبعت فعلًا (identity_context.ts، مكتوب بالفصحى)):

أهلاً بك! أنا بخير والحمد لله، أتمنى أن تكون بأفضل حال.

كيف يمكنني مساعدتك اليوم؟

## The answers the layer must not break

Two answers are product contracts with their own tests: who the assistant is, and who built it. They are answered from fixed strings, and "من أنت؟" is answered server-side with no model call at all, so those strings had to move to the same register as the layer or the same question would answer in two different voices depending on how it was asked.

> **من أنت؟** → أنا سولينا، مساعدك في Suly. بساعدك في الأسئلة والبحث والتحليل والكتابة والبرمجة، ولو وضع الوكيل شغال بستخدم أدوات التطبيق عشان أنفذ المهام اللي محتاجها.

> **مين اللي عملك؟** → طوّرني فريق Suly-Technologies، ومؤسس المشروع هو المهندس إسلام محمد البدوي.

The identity answer carries the name and both are Egyptian, and `egyptianRegisterHits` is asserted over the identity answer in `identity_context.test.mjs` so it cannot drift back to فصحى without a test failing.

## What is not measured here

- The answers came from the provider endpoint directly, not from the deployed function: nothing was deployed. The layer is applied inside the router, and the router's own tests cover that it is applied exactly once at the single dispatch point.
- `gemini-3.8-flash` answered twice and then stopped answering: 503 high demand first, then 429 quota exceeded on this key. Its two answers show the same pattern as the lite model (bare = Egyptian, product prompt = فصحى), but the long prompts never came back, so this model is not tested end to end.
- The drift guard measures register, not warmth. A reply can pass it and still be cold; read the answers above for that.
