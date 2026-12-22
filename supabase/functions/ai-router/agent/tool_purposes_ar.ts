// supabase/functions/ai-router/agent/tool_purposes_ar.ts
//
// The line the planner reads for the tools that carry real requests, in the person's own words.
//
// Two measurements on 18 Dec, both from the twenty-message bench:
//
//   * the right tool was first in 0 of 20 and in the top three in 1 of 20. The catalog's own
//     descriptions are Arabic and complete, but describeTools cuts every one of them to 58
//     characters, which keeps the first half («يقرأ مقالاً أو صفحة من رابط...») and drops the second
//     («استخدمها عندما...»). The planner was choosing from what a tool is, never from when to use it.
//   * eleven of the twenty messages need no tool at all, and the matcher still offered them tools -
//     «جهزلي رد» was handed course.lesson, «لخص» was handed device.read_file. A candidate the request
//     does not need is not neutral: the planner tries to use it.
//
// So a line here says three things, in this order: what it does, when to use it, and when not to.
// The third is the one that was missing, and it is the one that stops a wrong candidate from being
// used.
//
// This is not a second description: it is the planner's line, for the tools the bench reached. Every
// other tool keeps the catalog's 58-character line, and the catalog stays the source of truth for
// what a tool is - these lines only add the when.
export const TOOL_PURPOSES_AR: Readonly<Record<string, string>> = {
  "task.create":
    "بتعمل مهمة أو تذكير ليه في وقت معيّن، والوكيل بيرجع لها لوحده. استخدمها لما يقول «فكرني»، «ذكرني»، «كل يوم الساعة كذا». متستخدمهاش لطلب يتنفذ دلوقتي مرة واحدة - ده مش تذكير.",

  "reading.link_summary":
    "بتفتح رابط موجود في رسالته وتقرا محتواه وتلخصه. استخدمها لما الرسالة فيها لينك فعلي وهو عايز يعرف اللي جواه أو رأيك فيه. متستخدمهاش لسؤال عام مفيهوش رابط، ومتستخدمهاش لو الرابط لملف هو عايز يستخرجه - دي بتلخص، مش بتستخرج.",

  "reading.full_page":
    "بتفتح الرابط وترجع نص الصفحة نفسه من غير تلخيص ومن غير موديل، فالأرقام والتواريخ والاقتباسات بتوصل زي ما الصفحة كتبتها بالحرف. استخدمها لما السؤال محتاج رقم محدد أو اقتباس أو تاريخ من صفحة (عدد سكان، سعر، نسبة، إحصائية). متستخدمهاش لما هو عايز ملخص أو رأي في الصفحة - `reading.link_summary` أخف وأسرع، ومتستخدمهاش لملف هو عايز يستخرجه.",

  "reading.invoice_extract":
    "بتستخرج بيانات فاتورة أو إيصال من صورة أو PDF: البائع، التاريخ، الإجمالي، الضريبة، العناصر. استخدمها لما يبعت فاتورة أو إيصال ويسأل عن أرقامه. متستخدمهاش لمستند مش فاتورة، ومتستخدمهاش لو طلب يقرا ملف من جهازه - دي بتقرا اللي بيتبعت لها.",

  "web.search":
    "بتبحث على النت في حاجة بتتغير ومش عندك: سعر النهاردة، خبر، نتيجة، ميعاد. استخدمها لأي سؤال إجابته ممكن تكون اتغيرت من ساعة. متستخدمهاش لسؤال عن معلومة ثابتة أو عن حاجة في كلامه هو، ومتستخدمهاش لما يكون عندك نتيجة أداة في اللفة دي بتجاوب.",

  "document.excel":
    "بتبني ملف Excel حقيقي بجداول ومعادلات وترجعه لينك تحميل. استخدمها لما يطلب شيت أو جدول في ملف. متستخدمهاش لما يطلب جدول في الشات بس، ومتستخدمهاش لقراءة ملف عنده - دي بتبني، مش بتقرا.",

  "device.read_file":
    "بتقرا ملف من جهاز المستخدم اللي مربوط بيه. استخدمها لما يقول «افتح الملف اللي عندي» أو يديك مسار على جهازه. متستخدمهاش لملف اتبعت في المحادثة (ده بيوصلك لوحده)، ومتستخدمهاش للينك على النت - ده `reading.link_summary`.",

  "research.deep_search":
    "بتبحث بحث طويل في أكتر من مصدر وتجمع نتيجة موثقة بمراجعها. استخدمها لما يطلب بحث معمق أو مقارنة بين مصادر أو تقرير. متستخدمهاش لسؤال واحد إجابته سطر - `web.search` أرخص وأسرع، والبحث الطويل بياخد وقت.",

  "capability.open":
    "بتفتح عائلة قدرات كاملة (زي الملفات أو البريد) عشان الأدوات اللي جواها تبقى متاحة في الخطوة اللي بعدها. استخدمها لما الطلب محتاج شغل مش أداة واحدة، أو لما الأداة اللي محتاجها مش ظاهرة على سطحك. متستخدمهاش لما تكون الأداة اللي محتاجها موجودة بالفعل - ناديها على طول.",
};

/** The planner's line for a tool, when this module has one. */
export function plannerPurposeFor(toolName: string): string | null {
  const line = TOOL_PURPOSES_AR[toolName];
  return typeof line === "string" && line.trim().length > 0 ? line.trim() : null;
}
