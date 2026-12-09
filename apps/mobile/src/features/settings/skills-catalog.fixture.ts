import type { CatalogView } from "./skills-catalog";

/**
 * A real response captured from the skills-catalog function on 9 Dec 2026 10:14 EET, before the
 * function was deployed: the registry as it stands (37 skills) with availability computed against
 * this project's secrets and its enabled vision model (31 available). It is a saved sample, not
 * live data, and only the fixture source in skills-catalog.ts reads it.
 */
export const SKILLS_CATALOG_FIXTURE: CatalogView = {
  "families": [
    {
      "key": "writing",
      "labelAr": "الكتابة",
      "labelEn": "Writing",
      "total": 10,
      "available": 10,
      "skills": [
        {
          "id": "writing.translate",
          "title": "ترجمة",
          "description": "يترجم نصاً بين العربية ولغة أخرى ويعيد الترجمة وحدها. استخدمها عندما يطلب المستخدم ترجمة نص، بدل أن تترجمه بنفسك في الرد.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.proofread",
          "title": "تدقيق لغوي",
          "description": "يدقق نصاً عربياً إملائياً ونحوياً وترقيمياً ويعيد النص المصحّح وأهم التعديلات. استخدمها عندما يطلب المستخدم تدقيق نص.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.tashkeel",
          "title": "تشكيل",
          "description": "يضيف الحركات إلى نص عربي دون تغيير أي حرف. استخدمها عندما يطلب المستخدم تشكيل نص.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.formal_email",
          "title": "بريد رسمي",
          "description": "يكتب بريداً رسمياً مهذباً بموضوع وتحية وخاتمة من وصف الغرض. استخدمها عندما يطلب المستخدم بريداً رسمياً.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.social_post",
          "title": "منشور سوشيال",
          "description": "يكتب منشوراً واحداً جاهزاً للنشر على منصة يذكرها المستخدم، بنبرة مناسبة وهاشتاقات قليلة. استخدمها عندما يطلب المستخدم منشوراً لموقعه.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.ad_copy",
          "title": "نص إعلاني",
          "description": "يكتب ثلاث نسخ إعلانية: قصيرة ومتوسطة وطويلة، بلا مبالغات ولا أرقام مخترعة. استخدمها عندما يطلب المستخدم نصاً إعلانياً لمنتج أو خدمة.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.cover_letter",
          "title": "خطاب تقديم",
          "description": "يكتب خطاب تقديم للوظيفة المطلوبة من خبرة المستخدم وحدها، بفقرات قصيرة ودون خانات فارغة. استخدمها عندما يطلب المستخدم خطاب تقديم.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.official_request",
          "title": "خطاب رسمي لجهة",
          "description": "يكتب خطاب طلب أو شكوى رسمي لجهة أو إدارة، دون خانات فارغة ودون ذكر قوانين لم يذكرها المستخدم. استخدمها عندما يطلب المستخدم خطاباً رسمياً لجهة.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.application",
          "title": "طلب رسمي",
          "description": "يكتب طلباً رسمياً (وظيفة، قبول، منحة، إجازة، أو ما يشبهها) بصيغة رسمية كاملة. استخدمها عندما يطلب المستخدم تقديم طلب مكتوب لجهة.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "writing.content_ideas",
          "title": "أفكار محتوى",
          "description": "يقترح أفكار محتوى لمجال يذكره المستخدم، لكل فكرة زاوية وجمهور. استخدمها عندما يطلب المستخدم أفكاراً لما ينشره.",
          "family": "writing",
          "runner": "model",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        }
      ]
    },
    {
      "key": "documents",
      "labelAr": "المستندات",
      "labelEn": "Documents",
      "total": 4,
      "available": 4,
      "skills": [
        {
          "id": "document.word",
          "title": "مستند Word",
          "description": "يبني ملف Word (.docx) حقيقياً بعنوان ونص منسق (Markdown مبسط: عناوين #، قوائم -، فقرات) ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم مستنداً أو ملف Word أو تقريراً أو مذكرة كملف.",
          "family": "documents",
          "runner": "docgen",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "document.excel",
          "title": "جدول Excel",
          "description": "يبني ملف Excel (.xlsx) من ورقة أو أكثر، كل ورقة صفوف من الخلايا، ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم جدولاً أو شيت أو ملف Excel.",
          "family": "documents",
          "runner": "docgen",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "document.presentation",
          "title": "عرض تقديمي",
          "description": "يبني عرضاً تقديمياً حقيقياً (.pptx) بشرائح بتصميم عربي من اليمين لليسار ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم عرضاً أو بريزنتيشن أو شرائح.",
          "family": "documents",
          "runner": "docgen",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "document.pdf",
          "title": "ملف PDF",
          "description": "يبني ملف PDF عربياً بخط مضمّن، بعنوان ونص، وفهرس محتويات اختياري، ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم PDF أو ملفاً للطباعة.",
          "family": "documents",
          "runner": "docgen",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": [
            "network:fonts (Amiri/Naskh fetched from google/fonts at first use)"
          ]
        }
      ]
    },
    {
      "key": "reading",
      "labelAr": "القراءة",
      "labelEn": "Reading",
      "total": 4,
      "available": 3,
      "skills": [
        {
          "id": "reading.link_summary",
          "title": "تلخيص رابط",
          "description": "يقرأ مقالاً أو صفحة من رابط يرسله المستخدم ويلخّصه بالعربية في نقاط. استخدمها عندما يرسل المستخدم رابطاً ويطلب تلخيصه أو أهم ما فيه.",
          "family": "reading",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "reading.pdf_text",
          "title": "قراءة PDF",
          "description": "يقرأ نص ملف PDF من رابطه ثم يجيب عن سؤال المستخدم فيه أو يلخّصه. استخدمها عندما يرسل المستخدم رابط PDF ويسأل عن محتواه.",
          "family": "reading",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "reading.ocr",
          "title": "تحويل صورة إلى نص",
          "description": "يقرأ نصاً عربياً أو إنجليزياً من صورة (ورقة مطبوعة، خط يد، سكرين شوت) ويرجعه نصاً قابلاً للتعديل. استخدمها عندما يرسل المستخدم رابط صورة ويطلب نصها.",
          "family": "reading",
          "runner": "llm",
          "status": "ported_needs_key",
          "available": true,
          "reasonAr": null,
          "needs": [
            "a vision-capable model in the platform pool (image content parts)"
          ]
        },
        {
          "id": "reading.invoice_extract",
          "title": "استخراج بيانات فاتورة",
          "description": "يستخرج بيانات فاتورة أو إيصال من صورة أو PDF: البائع، التاريخ، الإجمالي، الضريبة، والعناصر. استخدمها عندما يرسل المستخدم فاتورة ويطلب بياناتها.",
          "family": "reading",
          "runner": "llm",
          "status": "ported_needs_key",
          "available": false,
          "reasonAr": "تحتاج مفاتيح VERYFI في أسرار المشروع، ولم يُضبط بعد.",
          "needs": [
            "VERYFI_* API keys (Studio used Veryfi OCR + the site-wide monthly cap)"
          ]
        }
      ]
    },
    {
      "key": "cv",
      "labelAr": "السيرة الذاتية",
      "labelEn": "CV",
      "total": 3,
      "available": 3,
      "skills": [
        {
          "id": "cv.write",
          "title": "كتابة سيرة ذاتية",
          "description": "يكتب سيرة ذاتية جديدة من بيانات المستخدم (الاسم، الوظيفة، الخبرات، التعليم، المهارات، التواصل) ويحفظها ملف Word أو PDF برابط تحميل. لمن لا سيرة عنده.",
          "family": "cv",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "cv.match",
          "title": "مطابقة سيرة بإعلان",
          "description": "يقارن سيرة ذاتية بإعلان وظيفة ويعطي عدد المتطلبات المطابقة من إجماليها، وما هو متوفر وما ينقص، وصياغات أقوى. نص في المحادثة بلا ملف.",
          "family": "cv",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "cv.tailor",
          "title": "ترتيب سيرة لإعلان",
          "description": "يرتّب سيرة المستخدم الموجودة لإعلان وظيفة، من كلماته فقط، ويحفظها ملف Word أو PDF مع قائمة بما ينقص. لا يضيف شيئاً من الإعلان ولا يعد بدرجة ATS.",
          "family": "cv",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        }
      ]
    },
    {
      "key": "study",
      "labelAr": "المذاكرة",
      "labelEn": "Study",
      "total": 5,
      "available": 5,
      "skills": [
        {
          "id": "study.summary",
          "title": "تلخيص مادة دراسية",
          "description": "يلخّص نصاً دراسياً أو محاضرة في نقاط منظمة مع المصطلحات المهمة. استخدمها عندما يلصق المستخدم نصاً دراسياً ويطلب تلخيصاً أو مذاكرة.",
          "family": "study",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "study.flashcards",
          "title": "بطاقات مراجعة",
          "description": "يبني بطاقات مراجعة (سؤال/جواب) من نص دراسي. استخدمها عندما يطلب المستخدم فلاش كاردز أو بطاقات للمراجعة.",
          "family": "study",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "study.quiz",
          "title": "اختبار قصير",
          "description": "يبني اختباراً قصيراً اختيار من متعدد من نص دراسي مع الإجابات في النهاية. استخدمها عندما يطلب المستخدم اختباراً أو أسئلة للمراجعة.",
          "family": "study",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "study.explain",
          "title": "شرح مبسط",
          "description": "يشرح فكرة أو جزءاً من نص دراسي ببساطة مع مثال. استخدمها عندما يطلب المستخدم شرحاً أو «فسّر لي».",
          "family": "study",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "study.plan",
          "title": "خطة مذاكرة",
          "description": "يبني خطة مذاكرة لأيام يحددها المستخدم من مواضيعه ووقته المتاح. استخدمها عندما يطلب المستخدم خطة أو جدول مذاكرة.",
          "family": "study",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        }
      ]
    },
    {
      "key": "research",
      "labelAr": "البحث",
      "labelEn": "Research",
      "total": 1,
      "available": 0,
      "skills": [
        {
          "id": "research.deep_search",
          "title": "بحث معمّق بمصادر",
          "description": "يبحث في الويب عن سؤال أو موضوع، يقرأ أهم الصفحات، ويجيب بالعربية مع ذكر المصادر بروابطها. استخدمها عندما يطلب المستخدم بحثاً أو معلومات حديثة موثقة.",
          "family": "research",
          "runner": "llm",
          "status": "ported_needs_key",
          "available": false,
          "reasonAr": "تحتاج TAVILY_API_KEY في أسرار المشروع، ولم يُضبط بعد.",
          "needs": [
            "TAVILY_API_KEY in the function secrets"
          ]
        }
      ]
    },
    {
      "key": "voice",
      "labelAr": "الصوت",
      "labelEn": "Voice",
      "total": 4,
      "available": 4,
      "skills": [
        {
          "id": "voice.meeting_notes",
          "title": "محضر اجتماع",
          "description": "يحوّل نص اجتماع ملصوقاً في المحادثة إلى محضر بالقرارات والمهام والمسؤولين. استخدمها فقط عندما يلصق المستخدم كلام الاجتماع نفسه.",
          "family": "voice",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "voice.voice_summary",
          "title": "تلخيص رسالة صوتية",
          "description": "يلخّص نص رسالة صوتية ملصوقاً في المحادثة في ملخص قصير مع المهام المطلوبة. استخدمها فقط عندما يلصق المستخدم نص الرسالة الصوتية نفسه.",
          "family": "voice",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "voice.notes",
          "title": "ملاحظات محاضرة",
          "description": "يحوّل نص محاضرة أو درس ملصوقاً في المحادثة إلى ملاحظات منظمة. استخدمها فقط عندما يلصق المستخدم نص المحاضرة نفسه.",
          "family": "voice",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "voice.interview",
          "title": "تدريب مقابلة",
          "description": "تدريب على مقابلة عمل: يقيّم إجابة المستخدم المكتوبة ويعطي ملاحظات ثم السؤال التالي. كل استدعاء دورة واحدة.",
          "family": "voice",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        }
      ]
    },
    {
      "key": "design",
      "labelAr": "التصميم",
      "labelEn": "Design",
      "total": 4,
      "available": 1,
      "skills": [
        {
          "id": "design.image_prompt",
          "title": "صياغة برومبت صورة",
          "description": "يصوغ برومبت احترافي لتوليد صورة (أو تعديلها) من وصف المستخدم، بالإنجليزية للصورة والعربية للشرح. استخدمها عندما يطلب المستخدم برومبت صورة أو وصفاً لتوليد صورة.",
          "family": "design",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "design.infographic",
          "title": "إنفوجرافيك",
          "description": "يرسم إنفوجرافيك من بيانات المستخدم.",
          "family": "design",
          "runner": "job",
          "status": "needs_adaptation",
          "available": false,
          "reasonAr": "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.",
          "needs": [
            "the chart renderer that Studio ran in the browser (decorate()) ported to a server-side renderer"
          ]
        },
        {
          "id": "design.logo_svg",
          "title": "لوجو SVG",
          "description": "يبني شعاراً بصيغة SVG.",
          "family": "design",
          "runner": "job",
          "status": "needs_adaptation",
          "available": false,
          "reasonAr": "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.",
          "needs": [
            "the SVG composer is client-side; a server version has to be written"
          ]
        },
        {
          "id": "design.website",
          "title": "بناء موقع",
          "description": "يبني صفحة موقع من وصف المستخدم.",
          "family": "design",
          "runner": "job",
          "status": "needs_adaptation",
          "available": false,
          "reasonAr": "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.",
          "needs": [
            "site_builder_jobs table",
            "preview + publish storage paths",
            "the consent-and-price gate in bridge.ts"
          ]
        }
      ]
    },
    {
      "key": "montage",
      "labelAr": "المونتاج",
      "labelEn": "Montage",
      "total": 2,
      "available": 1,
      "skills": [
        {
          "id": "montage.plan",
          "title": "خطة مونتاج",
          "description": "يتحقق من خطة مونتاج (مقاطع ومدد وانتقالات) ويعيد المدة النهائية وحدود الأداة قبل أي تنفيذ. استخدمها عندما يطلب المستخدم مونتاج فيديو من مقاطع يحددها، قبل التنفيذ.",
          "family": "montage",
          "runner": "docgen",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": []
        },
        {
          "id": "montage.render",
          "title": "تنفيذ مونتاج",
          "description": "ينفّذ مونتاج فيديو حقيقياً على Daytona ويعيد رابط MP4.",
          "family": "montage",
          "runner": "job",
          "status": "needs_adaptation",
          "available": false,
          "reasonAr": "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.",
          "needs": [
            "DAYTONA_API_KEY for the account that holds the suly-montage-v1 snapshot (Polt's account today)",
            "a montage_jobs queue on this project's credit model (Studio used profiles.credit_balance)",
            "the montage + montage-worker functions deployed"
          ]
        }
      ]
    }
  ],
  "counts": {
    "total": 37,
    "available": 31
  },
  "generatedAt": "2026-12-09T10:14:00.000Z"
};
