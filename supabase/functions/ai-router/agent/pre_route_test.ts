import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { asksForHeadline, classifyPreRoute, documentFailureReply, firstUrl, guardPageClaims, imageUnavailableReply, lastUrlInContext, normalizeForMatch, pageHeadlineReply, pageMissingReply, pageNoHeadlineReply, pageReadFailedReply, quotedSpans, refersToPage, requestedImage, ungroundedSpans, wantsLinkRead } from "./pre_route.ts";

Deno.test("a file request routes straight to the document skill, before any model chooses", () => {
  const route = classifyPreRoute("اعمل لي ملف Word فيه مقال عن فوائد المشي الصباحي");
  assertEquals(route, { kind: "document", fileKind: "docx" });
  assertEquals(classifyPreRoute("محتاج مستند PDF عن الخطة"), { kind: "document", fileKind: "pdf" });
});

Deno.test("a link the person wants read routes to the reader, and a bare link counts", () => {
  assertEquals(classifyPreRoute("لخص لي https://openai.com/news"), { kind: "link", url: "https://openai.com/news" });
  assertEquals(classifyPreRoute("https://openai.com/news"), { kind: "link", url: "https://openai.com/news" });
  assertEquals(classifyPreRoute("summarize https://example.com/post"), { kind: "link", url: "https://example.com/post" });
});

Deno.test("any link in the message is read, and a message with no link routes nowhere", () => {
  // Keywords used to decide this, and a real ask ("what is new at OpenAI?" plus the link) matched
  // none of them, reached plain chat and was answered from memory. Any link is read.
  assertEquals(wantsLinkRead("ده لينك شركتي على https://example.com وكنت عايز أعرف رأيك في الاسم"), "https://example.com");
  assertEquals(wantsLinkRead("إيه الجديد عند OpenAI؟ https://openai.com/news"), "https://openai.com/news");
  assertEquals(wantsLinkRead("إزاي أطبخ رز؟"), null);
  assertEquals(classifyPreRoute("إزاي أطبخ رز؟"), null);
  assertEquals(classifyPreRoute("صباح الخير"), null);
});

Deno.test("a file request phrased as a question still builds the file", () => {
  assertEquals(classifyPreRoute("ممكن تعملي تقرير Word عن المبيعات؟"), { kind: "document", fileKind: "docx" });
  assertEquals(classifyPreRoute("ممكن تعمل تقرير PDF عن المبيعات؟"), { kind: "document", fileKind: "pdf" });
});

Deno.test("a file request that also carries a link still makes the file", () => {
  const route = classifyPreRoute("لخص https://example.com/a واعمل لي ملف Word بيه");
  assertEquals(route, { kind: "document", fileKind: "docx" });
});

Deno.test("the link is trimmed of trailing punctuation", () => {
  assertEquals(firstUrl("شوف https://example.com/news."), "https://example.com/news");
  assertEquals(firstUrl("مفيش رابط هنا"), null);
});

Deno.test("a read that returned empty is replaced whole: no page content, and it says the read failed", () => {
  // What the model would have written from memory. None of it may survive.
  const invented = "أخبار OpenAI اليوم: أعلنت الشركة عن نموذج جديد وشراكات مع عدة بنوك، وأكدت أن الإيرادات تضاعفت.";
  const guarded = guardPageClaims(invented, { url: "https://openai.com/news", readOk: false });
  assertEquals(guarded, pageReadFailedReply("https://openai.com/news", true));
  for (const fragment of ["نموذج جديد", "شراكات", "الإيرادات"]) {
    assertEquals(guarded.includes(fragment), false, `invented content survived: ${fragment}`);
  }
  assert(guarded.includes("https://openai.com/news"));
  assert(guarded.includes("مقدرتش أفتح"));
  assert(guarded.includes("ذاكرتي"));
});

Deno.test("an empty read with an empty reply is still the failure sentence", () => {
  const guarded = guardPageClaims("", { url: "https://example.com/x", readOk: false });
  assertEquals(guarded.includes("مقدرتش أفتح"), true);
});

Deno.test("a real read keeps the summary, and a turn with no link is left alone", () => {
  const summary = "الصفحة عن أخبار الشركة.\n\nالمصدر: https://openai.com/news";
  assertEquals(guardPageClaims(summary, { url: "https://openai.com/news", readOk: true }), summary);
  assertEquals(guardPageClaims("إزاي أطبخ رز", { url: null, readOk: false }), "إزاي أطبخ رز");
});

Deno.test("the English failure sentence exists for a turn written in English", () => {
  const words = pageReadFailedReply("https://example.com/x", false);
  assert(words.includes("could not open"));
  assert(words.includes("invention"));
});

Deno.test("a read that claims success but came back empty is treated as a failed read", () => {
  const guarded = guardPageClaims("", { url: "https://example.com/x", readOk: true, arabic: true });
  assertEquals(guarded, pageReadFailedReply("https://example.com/x", true));
});

Deno.test("an image request is pre-routed to the honest sentence, not to a planner", () => {
  assertEquals(requestedImage("اعمل لي صورة لقطة بتشرب قهوة"), true);
  assertEquals(requestedImage("ممكن تعملي صورة عن البحر؟"), true);
  assertEquals(requestedImage("عدّل الصورة دي وخليها أفتح"), true);
  assertEquals(classifyPreRoute("اعمل لي صورة لقطة")?.kind, "image");
});

Deno.test("a passing mention of a picture is not an image request", () => {
  assertEquals(requestedImage("بعتلك الصورة امبارح"), false);
  assertEquals(requestedImage("الصورة دي حلوة"), false);
  assertEquals(classifyPreRoute("الصورة دي حلوة"), null);
});

Deno.test("the image sentence says it is off, names no failure and promises the switch", () => {
  const reply = imageUnavailableReply(true);
  assertEquals(reply.includes("مش متفعّل"), true);
  assertEquals(reply.includes("نموذج الصور"), true);
  assertEquals(/error|فشل/.test(reply), false);
});

Deno.test("a page reference with no link in the message resolves the link from the recent turns", () => {
  const context = "المصدر: https://openai.com/news\nشكراً";
  const route = classifyPreRoute("إيه أول عنوان خبر ظاهر في الصفحة دي؟", context);
  assertEquals(route, { kind: "link", url: "https://openai.com/news" });
  assertEquals(refersToPage("إيه أول عنوان خبر ظاهر في الصفحة دي؟"), true);
  assertEquals(refersToPage("كمل اللي فوق"), true);
  assertEquals(refersToPage("إزاي أطبخ رز؟"), false);
});

Deno.test("a page reference with no link anywhere is answered as no page, never with content", () => {
  assertEquals(classifyPreRoute("إيه أول عنوان خبر في الصفحة دي؟", "مفيش روابط هنا"), { kind: "no_page" });
  assertEquals(classifyPreRoute("إيه أول عنوان خبر في الصفحة دي؟"), { kind: "no_page" });
  const words = pageMissingReply(true);
  assert(words.includes("مفيش عندي صفحة"));
  assert(words.includes("ابعتلي الرابط"));
  assert(words.includes("ذاكرتي"));
});

Deno.test("the newest link in the conversation wins", () => {
  assertEquals(lastUrlInContext("https://a.example/1 ثم https://b.example/2."), "https://b.example/2");
  assertEquals(lastUrlInContext("no links"), null);
});

Deno.test("a file turn that produced no file says which input was missing", () => {
  const noData = documentFailureReply("no_document_text", true);
  assert(noData.includes("البيانات"));
  assert(noData.includes("Word"));
  const noFile = documentFailureReply("skill_returned_no_file", true);
  assert(noFile.includes("ما اتعملش"));
  assert(noFile !== noData);
  assertEquals(documentFailureReply("not_attempted", false).includes("No real file"), true);
});

Deno.test("a question about the page's own headline is recognised as one, and a summary request is not", () => {
  assertEquals(asksForHeadline("إيه أول عنوان خبر ظاهر في الصفحة دي؟"), true);
  assertEquals(asksForHeadline("ايه عنوان المقال؟"), true);
  assertEquals(asksForHeadline("what is the first headline on that page?"), true);
  assertEquals(asksForHeadline("لخصلي الصفحة دي"), false);
  assertEquals(asksForHeadline("إيه رأيك في الاسم؟"), false);
});

Deno.test("the headline answer is the page's own words, quoted, with the URL under it", () => {
  const reply = pageHeadlineReply({ title: "الموقع", headlines: ["الذهب يسجل أعلى مستوى في شهر", "الدولار يتراجع"] }, "https://example.com/news", true);
  assert(reply.includes("«الذهب يسجل أعلى مستوى في شهر»"));
  assert(reply.includes("https://example.com/news"));
  assertEquals(reply.includes("الموقع"), false, "the site title was used as the headline");
  const none = pageHeadlineReply({ title: "الموقع", headlines: ["الموقع"] }, "https://example.com/news", true);
  assertEquals(none.includes("الموقع"), true);
});

Deno.test("a quoted headline that is not on the page replaces the whole answer", () => {
  const page = "أخبار الاقتصاد\nالذهب يتراجع مع صعود الدولار\nتقرير عن الأسواق";
  const invented = "أول عنوان في الصفحة: «الذهب يسجل أعلى مستوى في شهر»\n\nالمصدر: https://example.com/news";
  assertEquals(ungroundedSpans(invented, page).length, 1);
  assertEquals(guardPageClaims(invented, { url: "https://example.com/news", readOk: true, pageText: page }), pageReadFailedReply("https://example.com/news", true));
  assertEquals(quotedSpans(invented), ["الذهب يسجل أعلى مستوى في شهر"]);
});

Deno.test("a headline that is on the page survives the guard, whatever its spelling", () => {
  // The page writes it with a hamza and a diacritic; the answer quotes it without them.
  const page = "أخبار الاقتصاد\nالذَّهب يسجل أعلى مستوى في شهر\nتقرير عن الأسواق";
  const answer = "أول عنوان في الصفحة: «الذهب يسجل أعلى مستوى في شهر»\n\nالمصدر: https://example.com/news";
  assertEquals(ungroundedSpans(answer, page), []);
  assertEquals(guardPageClaims(answer, { url: "https://example.com/news", readOk: true, pageText: page }), answer);
  assertEquals(normalizeForMatch("الذَّهب"), normalizeForMatch("الذهب"));
});

Deno.test("a page that opened with no headline of its own says so and names the URL", () => {
  const words = pageNoHeadlineReply("https://example.com/empty", true);
  assert(words.includes("https://example.com/empty"));
  assert(words.includes("مش هأخترع"));
  assertEquals(words.includes("مقدرتش أفتح"), false, "an opened page was reported as unreadable");
  assert(pageNoHeadlineReply("https://example.com/empty", false).includes("will not make one up"));
});

Deno.test("the plainest way he asks for his last email is not a page request", () => {
  // The exact sentence that came back «مفيش عندي صفحة أقراها ... ابعتلي الرابط» on 13 Dec.
  const asked = "هاتلي آخر إيميل وصلني، وعايز أعرف مين اللي بعته والموضوع";
  assertEquals(classifyPreRoute(asked), null);
  assertEquals(refersToPage(asked), false);
  assertEquals(classifyPreRoute("مين اللي بعته؟"), null);
  assertEquals(classifyPreRoute("ابعتلي آخر رسالة في جميل"), null);
});

Deno.test("a real page reference still reaches the page route", () => {
  assertEquals(refersToPage("المقال اللي بعته ليا مفيهوش رقم"), true);
  assertEquals(refersToPage("الصفحة اللي بعتها لي مش شغالة"), true);
  assertEquals(refersToPage("الصفحة دي فيها إيه؟"), true);
  const routed = classifyPreRoute("الصفحة اللي بعتها لي مش شغالة");
  assertEquals(routed, { kind: "no_page" });
});

Deno.test("pre-route: a family's own door word beats the bare link beside it", () => {
  const link = "https://raw.githubusercontent.com/eslam/skills/main/skills/hello.md";
  // The words are what he actually types, and the link is the thing he is contributing.
  assertEquals(classifyPreRoute(`ساهم بيه ${link}`, "", { familyDoor: true }), null);
  // The same sentence with nothing else to go on is still a page to read.
  assertEquals(classifyPreRoute(link, "", { familyDoor: false }), { kind: "link", url: link });
  // No option passed is the old behaviour, so no other caller changes shape.
  assertEquals(classifyPreRoute(link), { kind: "link", url: link });
  // «لخص» is the study family's word, but the ask is the page itself, so the page still wins.
  assertEquals(classifyPreRoute(`لخص لي ${link}`, "", { familyDoor: true }), { kind: "link", url: link });
});

Deno.test("pre-route: a file or a picture still wins over a door word", () => {
  assertEquals(classifyPreRoute("ساهم بيه واعمل لي ملف Word بالكلام ده", "", { familyDoor: true }), {
    kind: "document",
    fileKind: "docx",
  });
  assertEquals(classifyPreRoute("اعمل لي صورة عن الشركة", "", { familyDoor: true })?.kind, "image");
});
