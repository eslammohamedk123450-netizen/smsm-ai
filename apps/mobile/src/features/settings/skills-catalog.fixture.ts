import type { CatalogView } from "./skills-catalog";

/**
 * A real response captured from the skills-catalog function on 9 Dec 2026 10:25 EET, matching the
 * deployed v2 (the registry with the ported design skills): 37 skills, 33 available. It is a saved
 * sample, not live data, and only USE_SAVED_SKILLS_CATALOG in skills-catalog.ts reads it.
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
            "خطوط عربية (أميري ونسخ) بتتحمّل أول استخدام"
          ],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
            "موديل بيقرا الصور"
          ],
          "connectToolkit": null
        },
        {
          "id": "reading.invoice_extract",
          "title": "استخراج بيانات فاتورة",
          "description": "يستخرج بيانات فاتورة أو إيصال من صورة أو PDF: البائع، التاريخ، الإجمالي، الضريبة، والعناصر. استخدمها عندما يرسل المستخدم فاتورة ويطلب بياناتها.",
          "family": "reading",
          "runner": "llm",
          "status": "ported_needs_key",
          "available": false,
          "reasonAr": "محتاجة مفاتيح خدمة تقرأ الفواتير والإيصالات، ولسه ما اتظبطش في إعدادات المشروع.",
          "needs": [
            "مفاتيح خدمة تقرأ الفواتير والإيصالات"
          ],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "reasonAr": "محتاجة مفتاح بحث على الويب، ولسه ما اتظبطش في إعدادات المشروع.",
          "needs": [
            "مفتاح بحث على الويب"
          ],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
        }
      ]
    },
    {
      "key": "design",
      "labelAr": "التصميم",
      "labelEn": "Design",
      "total": 4,
      "available": 3,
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
          "needs": [],
          "connectToolkit": null
        },
        {
          "id": "design.infographic",
          "title": "إنفوجرافيك",
          "description": "يرسم إنفوجرافيك أو رسماً بيانياً (أعمدة، خطوط، دائري، حلقي) أو بطاقات أرقام أو خطوات من بيانات المستخدم، ويعيد ملف SVG للتنزيل. استخدمها عندما يعطي المستخدم أرقاماً أو مراحل ويطلب رسماً أو إنفوجرافيك.",
          "family": "design",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": [],
          "connectToolkit": null
        },
        {
          "id": "design.logo_svg",
          "title": "لوجو SVG",
          "description": "يصمم شعاراً بصيغة SVG من وصف المستخدم (اسم المشروع ومجاله وألوانه) ويعيد ملفاً قابلاً للتنزيل والتعديل. لا يولّد صوراً نقطية. استخدمها عندما يطلب المستخدم لوجو أو شعاراً.",
          "family": "design",
          "runner": "llm",
          "status": "ported",
          "available": true,
          "reasonAr": null,
          "needs": [],
          "connectToolkit": null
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
            "طابور شغل لبناء الموقع",
            "مكان لتخزين الصفحات المنشورة",
            "موافقة صريحة على العنوان والتفاصيل قبل النشر"
          ],
          "connectToolkit": null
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
          "needs": [],
          "connectToolkit": null
        },
        {
          "id": "montage.render",
          "title": "تنفيذ مونتاج",
          "description": "ينفّذ مونتاج فيديو حقيقياً ويرجّع رابط MP4.",
          "family": "montage",
          "runner": "job",
          "status": "needs_adaptation",
          "available": false,
          "reasonAr": "تحتاج نقل جزء من ستوديو إلى هذه المنصة قبل أن تعمل.",
          "needs": [
            "مفتاح خدمة تشغيل المونتاج للحساب اللي فيه نسخة المونتاج",
            "طابور شغل للمونتاج جوه المشروع",
            "خدمة المونتاج وخدمة التنفيذ بتاعتها متنشرين"
          ],
          "connectToolkit": null
        }
      ]
    }
  ],
  "counts": {
    "total": 37,
    "available": 33
  },
  "generatedAt": "2026-12-09T10:25:00.000Z"
};
