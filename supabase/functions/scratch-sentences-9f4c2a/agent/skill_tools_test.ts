import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chatSkillsIndex, FAMILY_OFFERS, FAMILY_SUMMARY, floorFamilies, FREE_SKILLS, MEDIA_SKILLS, OFFERED_SKILLS, familySkillTools, freeSkillIds, offeredSkillIds, plannerSkillTools, SKILL_STEP_LABELS } from "./skill_tools.ts";
import { isSkillTool, getSkill } from "../skills/registry.ts";

const names = (text: string) => plannerSkillTools(text).map((tool) => tool.name);

Deno.test("a Word request offers the document builders the executor can already run", () => {
  const tools = plannerSkillTools("اعمل لي ملف Word فيه مقال عن فوائد المشي الصباحي");
  const got = tools.map((tool) => tool.name);
  assert(got.includes("document.word"), got.join(","));
  assert(got.includes("document.pdf"));
  const word = tools.find((tool) => tool.name === "document.word")!;
  assertEquals(word.requiresApproval, false);
  assertEquals((word.inputSchema as { required: string[] }).required.includes("content"), true);
  assertEquals(typeof word.description, "string");
  assert((word.description ?? "").length > 10);
});

Deno.test("a spreadsheet or a deck asks for its own builder", () => {
  assert(names("جهز لي ملف Excel بالمصروفات").includes("document.excel"));
  assert(names("اعمل عرض تقديمي عن المشروع").includes("document.presentation"));
});

Deno.test("a link in the message offers nothing: reading is the door's, and the link stays an argument", () => {
  // URL_PATTERN used to add reading.link_summary to every link-bearing turn, and floorFamilies used
  // it to open the reading family. Both left on 15 Dec: a URL in the message is a fact the page-claim
  // guard reads afterwards, not a family decision. «ساهم بالرابط ده» has to reach the contribution
  // tool with the link as its argument, and a turn that pre-opened reading answered with the page.
  // «لخص» still opens the study family by its own words - that is the floor, and it is not a link
  // rule. What must be gone is the reader: no link offers reading.link_summary any more.
  const summarize = names("لخص لي https://example.com/article");
  assertEquals(summarize.includes("reading.link_summary"), false, summarize.join(","));
  assertEquals(names("اقرأ https://example.com/report.pdf").includes("reading.pdf_text"), false);
  // The capability is still there, behind the door.
  const reading = familySkillTools("reading").map((tool) => tool.name);
  assert(reading.includes("reading.link_summary"), reading.join(","));
  assert(reading.includes("reading.pdf_text"), reading.join(","));
});

Deno.test("an ordinary question pays for no extra tools", () => {
  assertEquals(names("إزاي أطبخ رز؟"), []);
  assertEquals(names(""), []);
  assertEquals(names("صباح الخير"), []);
});

Deno.test("no metered skill is ever offered, whatever the message asks for", () => {
  const asked = plannerSkillTools("ابحثلي بحث عميق عن أسعار الذهب، واستخرج بيانات فاتورة، واقرأ الصورة دي");
  const got = asked.map((tool) => tool.name);
  for (const metered of ["research.deep_search", "reading.invoice_extract", "reading.ocr"]) {
    assertEquals(got.includes(metered), false, `${metered} is metered and must stay unreachable in free mode`);
  }
  for (const tool of asked) assert(OFFERED_SKILLS.includes(tool.name), tool.name);
});

Deno.test("a picture request is answered by the media door, not by the message's words", () => {
  // The exact message the live test sent, and the turn it used to end in: "no tool ran". The words no
  // longer pre-open the family - `mediaSkillIntents` is gone - so the offer is the door's, and the
  // test that the door reaches the generator lives in chat_door_test.ts where the turn is real.
  const got = names("اعملي صورة قطة صغيرة بتشرب لبن");
  assert(got.includes("media.image_generate") === false, `the words pre-opened the media family: ${got.join(",")}`);
  const tool = familySkillTools("media").find((t) => t.name === "media.image_generate")!;
  assertEquals((tool.inputSchema as { required: string[] }).required, ["prompt"]);
  assert((tool.description ?? "").length > 10);
  assert(typeof SKILL_STEP_LABELS["media.image_generate"] === "string", "the step row needs a label");
});

Deno.test("the media door offers all four media skills, whatever the sentence says", () => {
  const offered = familySkillTools("media").map((tool) => tool.name);
  for (const id of MEDIA_SKILLS) {
    assert(offered.includes(id), `${id} is behind the media door but was not offered by it`);
  }
  // The sentence no longer decides which of them is reachable: a voice note, a recording and an edit
  // all open the same family and the model picks inside it.
  assertEquals(names("اقرا الرسالة دي بصوت").includes("media.text_to_speech"), false);
  assertEquals(names("فرّغ التسجيل ده لنص").includes("media.transcribe"), false);
});

Deno.test("every media name offered is a skill the dispatcher will actually run", () => {
  assertEquals(offeredSkillIds().length, OFFERED_SKILLS.length);
  for (const id of MEDIA_SKILLS) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
    assert(getSkill(id) !== null, `${id} has no spec`);
  }
});

Deno.test("a writing ask opens the writers, a study ask the study set, a CV ask the CV set", () => {
  const write = names("ترجم النص ده للإنجليزي");
  assert(write.includes("writing.translate"), write.join(","));
  assert(names("لخص المحاضرة دي").includes("study.summary"));
  assert(names("اعمل لي سي في لوظيفة باك اند").includes("cv.write"));
  assert(names("اكتب لي بوست عن القهوة").includes("content.write_post"));
  assert(names("اعمل لي لوجو لمشروعي").includes("design.logo_svg"));
  assert(names("اعمل لي موقع بسيط لمشروعي").includes("site.build_page"));
  assert(names("جهز لي خطة مونتاج للفيديو").includes("montage.plan"));
  assert(names("ملاحظات اجتماع النهارده").includes("voice.meeting_notes"));
});

Deno.test("a mail or a calendar ask opens that family, and nothing else's", () => {
  const mail = names("ابحث في ايميلي عن فاتورة الشهر ده");
  assert(mail.includes("gmail.search"), mail.join(","));
  assertEquals(mail.includes("calendar.list_events"), false, "a mail ask offered calendar tools");
  const cal = names("عندي اجتماع بكرة الساعة 5، شوف التقويم");
  assert(cal.includes("calendar.list_events"), cal.join(","));
  assertEquals(cal.includes("gmail.search"), false, "a calendar ask offered mail tools");
  assert(names("افتح لي ملف في الدرايف").includes("drive.search"));
  assert(names("افتح الـ pull request ده").includes("github.list_pull_requests"));
});

Deno.test("no family door opens a skill that spends, or one that is not ready", () => {
  const offered = new Set(offeredSkillIds());
  for (const [family, offer] of Object.entries(FAMILY_OFFERS)) {
    for (const id of offer.skills) {
      assert(offered.has(id), `${family} offers ${id}, which is not offered at all`);
      assertEquals(isSkillTool(id), true, `${family} offers ${id}, which the executor cannot run`);
      assertEquals(
        ["reading.ocr", "reading.invoice_extract", "design.infographic", "research.deep_search", "montage.render"].includes(id),
        false,
        `${family} offers the metered ${id}`,
      );
      // The vault was held out of this table while its migration had not landed; it is in
      // now, and the registry checks above are what keep a not-ready skill out of a door.
    }
  }
});

Deno.test("every offered name is a skill the dispatcher will actually run", () => {
  assertEquals(freeSkillIds().length, FREE_SKILLS.length);
  for (const id of freeSkillIds()) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
    assert(getSkill(id) !== null);
  }
});

Deno.test("each offered tool carries a real schema and a step label the panel can show", () => {
  for (const tool of plannerSkillTools("اعمل ملف Word وملف Excel ولخص https://example.com/a")) {
    const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown> };
    assertEquals(schema.type, "object");
    assert(Object.keys(schema.properties ?? {}).length > 0, `${tool.name} has no properties`);
    const label = SKILL_STEP_LABELS[tool.name];
    assert(typeof label === "string" && label.length > 0, `${tool.name} has no step label`);
  }
});

Deno.test("the vault door opens on a vault ask and stays shut on a password question", () => {
  for (const text of [
    "خد المفتاح ده وحطه في الخزنة",
    "ضيف مفتاح API جديد",
    "الخزنة فيها ايه",
    "وريني الأسرار اللي عندي",
    "احفظ التوكن ده",
    "خزنتي فيها كام سر",
    "save this key",
    "add my api key to the vault",
    "what's in my vault",
    "list my secrets",
    "اعرض لي المفاتيح",
    "ممكن تضيف المفتاح ده",
    "هات لي المفاتيح",
  ]) {
    const got = names(text);
    assert(got.includes("vault.list") || got.includes("vault.request_secret"), `${text} offered ${got.join(",")}`);
  }
  for (const text of [
    "ايه الفرق بين الباسورد والـ passkey؟",
    "نسيت الباسورد بتاع الإيميل",
    "how do I reset my password",
    "what is an api key",
    "امتى أحتاج أغير كلمة السر",
    "الموقع بيطلب مفتاح تحقق",
    "كيف أحمي حسابي بكلمة سر قوية",
    "احفظ كلمة السر في مكان آمن",
    "ليه المفتاح ده مش شغال",
    "explain how api keys work",
    "اكتب لي سي في",
    "لخص المحاضرة",
    "اكتب لي بوست عن الأمان",
    "translate this paragraph",
  ]) {
    const got = names(text).filter((name) => name.startsWith("vault."));
    assertEquals(got.length, 0, `${text} offered ${got.join(",")}`);
  }
  const link = plannerSkillTools("ضيف مفتاح API جديد").find((tool) => tool.name === "vault.request_secret");
  // A link is a capability: it writes one expiring row and hands back a url that can put a secret
  // into the person's vault, so the loop stops at a preview before it mints anything.
  assertEquals(link?.requiresApproval, true, "asking for a secret must stop for a confirmation");
  assertEquals(link?.effect, "write");
  assertEquals(FAMILY_OFFERS.vault.skills.length, 3);
  for (const id of FAMILY_OFFERS.vault.skills) {
    assert(isSkillTool(id), `${id} is offered but the registry cannot run it`);
    assert(OFFERED_SKILLS.includes(id), `${id} is not in the allow-list`);
    assert(offeredSkillIds().includes(id), `${id} is not runnable`);
    assert(getSkill(id) !== null, `${id} is not registered`);
  }
});

Deno.test("a plain-text file request reaches a skill that can actually build one", () => {
  // «ملف نصي» offered Word and PDF only, so the model asked which format he wanted and no file was
  // written (14 Dec, capability test). The builder now takes format: txt|md|docx, and the title has
  // a default, so the request needs nothing from him to produce a file.
  const tools = plannerSkillTools("اعمل ملف نصي فيه 3 سطور عن ليلة اختبار الجودة");
  const word = tools.find((tool) => tool.name === "document.word");
  assert(word !== undefined, tools.map((tool) => tool.name).join(","));
  const schema = word!.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
  assertEquals(schema.required?.includes("content"), true);
  assertEquals(schema.required?.includes("title"), false, "a title must not be required to write a file");
  const format = schema.properties?.format as { enum?: string[] } | undefined;
  assertEquals(format?.enum?.includes("txt"), true);
});

Deno.test("the plain-chat skills index names every family and how to ask for it", () => {
  const index = chatSkillsIndex();
  for (const family of Object.keys(FAMILY_OFFERS)) {
    assert(FAMILY_SUMMARY[family], `${family} has no line in the chat index`);
    assert(index.includes(FAMILY_SUMMARY[family]), `${family}'s line is missing from the index`);
  }
  // The three requests that failed on 14 Dec are the ones the index has to make reachable.
  assert(index.includes("مواعيدك"), "the calendar line is missing");
  assert(index.includes("جيت هاب"), "the GitHub line is missing");
  assert(index.includes("ملف نصي"), "the plain-text file is missing");
  assert(index.includes("متقولش «مش قادرة»"), "the index does not forbid the refusal it replaces");
  // The instruction that sent him back to re-say the request in a service's words is gone: that was
  // the instruction for feeding the word lists, and the door is how a family opens now.
  assert(!index.includes("بنفس كلمات الخدمة"), "the index still tells her to ask him to re-say the request");
  assert(index.includes("capability.open"), "the index does not name the door that opens the family");
});

Deno.test("a company ask opens the company family, and the order it offers stops for his approval", () => {
  const got = names("ابعت للشركة أمر: فكرة إعلان للعيد");
  assert(got.includes("company.order"), got.join(","));
  assert(got.includes("company.state"), "the day is one question away, so it comes with the family");
  const order = plannerSkillTools("ابعت للشركة أمر: فكرة إعلان للعيد").find((tool) => tool.name === "company.order")!;
  assertEquals(order.effect, "write");
  assertEquals(order.requiresApproval, true, "an order spends his credits, so it stops at a card");
  // His own sentences, not the tool ids: the words he actually uses for the company.
  for (const text of ["اعمل شركة تسويق للملابس", "وظّف لي مصمم في قسم التصميم", "إيه أخبار شركتي النهاردة؟"]) {
    const opened = names(text);
    assert(opened.some((name) => name.startsWith("company.")), `${text} offered ${opened.join(",")}`);
  }
  // «قسم» on its own is an oath, not a department, and must not open six tools.
  assertEquals(names("قسم بالله ما قصدت").filter((name) => name.startsWith("company.")), []);
});

Deno.test("an invite or a contribution ask opens its own family and nothing else", () => {
  const invite = names("ابعتلي لينك الدعوة بتاعي");
  assert(invite.includes("invites.link"), invite.join(","));
  assert(names("مين دخل من لينكي؟").includes("invites.joined"));
  const contribution = names("مساهماتي إيه؟");
  assert(contribution.includes("contributions.mine"), contribution.join(","));
  assert(names("الناس ساهمت بإيه").includes("contributions.community"));
  // No invite is ever offered: handing somebody a door into his account is his own act, and the
  // planning stage is told so. If one is ever added, this line is where the decision gets argued.
  const offered = names("اعمل لي دعوة لصاحبي أحمد");
  assertEquals(offered.filter((name) => name.startsWith("invites.")).length, 2, "only the two reads exist");
  assertEquals(offered.includes("invites.create"), false);
});

Deno.test("a link never opens a family by itself, and a door word still opens its own", () => {
  // opensFamilyDoor is gone with the pre-route's answer path; the floor is what is left to test, and
  // the point of the old test survives in it: a bare link opens nothing, a family's own words open
  // that family and nothing else. The contribution sentence is the one that made the rule necessary.
  assertEquals(floorFamilies("https://openai.com/news"), []);
  assertEquals(floorFamilies("ساهم بيه https://raw.githubusercontent.com/eslam/skills/main/skills/hello.md").includes("contributions"), true);
  assertEquals(floorFamilies("ابعت اللينك ده لشركتي https://example.com/x").includes("company"), true);
  assertEquals(floorFamilies("لخص لي https://openai.com/news").includes("reading"), false);
  assertEquals(floorFamilies(""), []);
});
