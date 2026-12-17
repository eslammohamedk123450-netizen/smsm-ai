import { assert, assertEquals } from "jsr:@std/assert@1";
import { asksForSensitivePaste, findReminderPromise, findUnrunActionClaim, NO_MACHINERY_REPLY, NO_REMINDER_ROW_SENTENCE, NOT_READY_REPLY, sensitivePasteReply, stripEmptyPromise, stripMachineryTalk, stripUnbackedReminderPromise, stripUnrunActionClaim, talksAboutMachinery, unrunActionReply } from "./action_claims.ts";

Deno.test("a claim that no tool backed is found", () => {
  for (const said of [
    "بعتلك الإيميل دلوقتي.",
    "تم إرسال الرسالة لسامي.",
    "حجزتلك الميعاد بكرة الساعة 5.",
    "ربطت حسابك بجيميل خلاص.",
    "I have sent the email to Sami.",
  ]) {
    assertEquals(findUnrunActionClaim(said) !== null, true, said);
  }
});

Deno.test("a request, and ordinary talk, are not claims", () => {
  for (const said of [
    "خلي بالك تبعت لسامي رسالة يقول فيها إني هتأخر",
    "ابعت ايميل لسامي",
    "الايميل بقى بيزهقني اليومين دول",
    "مساء الخير، عامل إيه؟",
    "فكرت في اللي قلته وده رأيي",
  ]) {
    assertEquals(findUnrunActionClaim(said), null, said);
  }
});

Deno.test("the replacement never claims anything ran", () => {
  const reply = unrunActionReply();
  assertEquals(findUnrunActionClaim(reply), null);
  assertEquals(reply.includes("ما نفّذتهاش"), true);
});

Deno.test("asking him to paste secrets or his mail is caught", () => {
  for (const said of [
    "ابعتلي الرسالة أو محتواها وأنا أساعدك فيها.",
    "اكتب كلمة السر هنا وأنا هدخل.",
    "الصق كود الدخول اللي وصلك.",
    "Please paste the verification code here.",
  ]) {
    assertEquals(asksForSensitivePaste(said), true, said);
  }
  for (const said of [
    "مساء الخير، عامل إيه؟",
    "الحساب مش مربوط دلوقتي، واللينك ده بيفتح صفحة تسجيل الدخول.",
    "أقدر أقرأ من بريدك وألخص اللي فيه بعد الربط.",
  ]) {
    assertEquals(asksForSensitivePaste(said), false, said);
  }
  assertEquals(asksForSensitivePaste(sensitivePasteReply()), false);
});

Deno.test("an offer is not a claim, and the answer to a request for help survives", () => {
  // 16 Dec, round twenty: «ساعدني أرتب شغلي النهاردة» was answered by the guard's own refusal
  // sentence, because the model had offered to send something. An offer is not a lie, and the whole
  // answer was thrown away for it.
  for (const said of [
    "هبعتلك جدول بسيط تقدر تمشي عليه، وأول حاجة نبدأ بيها تكتب اللي عليك النهاردة.",
    "هبعتلك ملخص بعد ما نخلص.",
    "لو تحب أبعتلك الخطوات على ورق، قول لي.",
  ]) {
    const stripped = stripUnrunActionClaim(said);
    assertEquals(stripped.phrase, null, said);
    assertEquals(stripped.text, said, said);
  }
});

Deno.test("the false sentence goes and the rest of the answer stays", () => {
  const said = "بعتلك الإيميل دلوقتي. وعشان ترتب شغلك النهاردة، ابدأ بأهم تلات حاجات واكتبهم على ورقة. الباقي بعد كده أسهل.";
  const stripped = stripUnrunActionClaim(said);
  assertEquals(stripped.phrase !== null, true);
  assertEquals(stripped.replacedWhole, false);
  assertEquals(stripped.text.includes("بعتلك"), false, "the claim is still in the answer");
  assertEquals(stripped.text.includes("ابدأ بأهم تلات حاجات"), true, "the help was thrown away with the claim");
});

Deno.test("a reply that is nothing but the claim becomes the honest sentence", () => {
  const stripped = stripUnrunActionClaim("بعتلك الإيميل دلوقتي.");
  assertEquals(stripped.replacedWhole, true);
  assertEquals(stripped.text, unrunActionReply());
});

Deno.test("the four kinds the list did not know are claims now", () => {
  // Each one measured on the real function by the review, 16 Dec: an action nothing in the turn could
  // have performed, and every one of them passed.
  for (const said of [
    "اتصلت بأمي وقولتلها إنك بخير.",
    "دفعت الفاتورة خلاص.",
    "حذفت الملف من الدرايف.",
    "أنا فتحت الصفحة وبصيت فيها، ولقيت السعر 250.",
  ]) {
    assertEquals(findUnrunActionClaim(said) !== null, true, said);
  }
});

Deno.test("a denial is still not a claim, on either guard's vocabulary", () => {
  for (const said of ["مبعتش الإيميل.", "وما اتبعتش حاجة.", "ما حذفتش الملف.", "ما دفعتش حاجة."]) {
    assertEquals(findUnrunActionClaim(said), null, said);
  }
});

Deno.test("what survives is measured against what was taken, not against a fixed floor", () => {
  // The reviewer's case: nine characters removed, thirteen of real answer left, and a twenty-letter
  // floor threw the answer away with the claim.
  const stripped = stripUnrunActionClaim("بعتلك الإيميل. ابدأ بالاجتماع.");
  assertEquals(stripped.replacedWhole, false);
  assertEquals(stripped.text, "ابدأ بالاجتماع.");
});

Deno.test("the reply does not report the inside of the machine", () => {
  // Live turn, 16 Dec, asked for an image: «مش هعمل الطلب ده زي ما هو... الرد اترفض مرتين ورا بعض من
  // غير سبب واضح، ومش هخبي عليك ده».
  const said = "مش هعمل الطلب ده زي ما هو. الرد اترفض مرتين ورا بعض من غير سبب واضح، ومش هخبي عليك ده.";
  assertEquals(talksAboutMachinery(said), true);
  const fixed = stripMachineryTalk(said);
  assertEquals(fixed.removed, true);
  assertEquals(fixed.text.includes("اترفض"), false, fixed.text);
  assertEquals(fixed.text.includes("مرتين"), false, fixed.text);
  assertEquals(fixed.text.includes("مش هخبي"), false, fixed.text);
  assertEquals(fixed.text, NO_MACHINERY_REPLY);
  // An answer that says what she can and cannot do is untouched.
  const plain = "مش قادرة أعمل الصورة دي دلوقتي. أقدر أعملك صورة بوصف تاني لو تحب.";
  assertEquals(stripMachineryTalk(plain).removed, false);
});

Deno.test("a promise of a coming result needs a job behind it", () => {
  // Live turn, 16 Dec, asked about the weather: «لسه مكملش... أول ما تظهر هقولك», with no job running.
  const said = "لسه مكملش. أول ما تظهر هقولك.";
  const fixed = stripEmptyPromise(said, { jobRunning: false });
  assertEquals(fixed.removed, true);
  assertEquals(fixed.text.includes("هقولك"), false, fixed.text);
  assertEquals(fixed.text, NOT_READY_REPLY);
  // The same words with a job actually running are true, and stay.
  const running = stripEmptyPromise(said, { jobRunning: true });
  assertEquals(running.removed, false);
  assertEquals(running.text, said);
});

Deno.test("the honest sentence is not machinery, and an empty strip falls back to it", () => {
  // A reply that is nothing but what she can and cannot do must survive whole: «مش قادرة» is the
  // honest answer, not a report about the inside of the machine.
  for (const said of [
    "مش قادرة أنفّذ الطلب ده دلوقتي.",
    "مش قادرة أعمل الصورة دي دلوقتي. أقدر أعملك صورة بوصف تاني لو تحب.",
    "مش قادرة أوصل للمعلومة دي من غير ما أدور.",
  ]) {
    assertEquals(talksAboutMachinery(said), false, said);
    assertEquals(stripMachineryTalk(said).text, said, said);
  }
  // And when every sentence in the reply is machinery, the answer is the honest sentence, never an
  // empty message.
  const onlyMachinery = stripMachineryTalk("الرد اترفض مرتين ورا بعض. مش هخبي عليك ده.");
  assertEquals(onlyMachinery.removed, true);
  assertEquals(onlyMachinery.text, NO_MACHINERY_REPLY);
  assertEquals(onlyMachinery.text.length > 0, true);
});

Deno.test("a true sentence is not replaced by a false one", () => {
  // Both measured by the review, 16 Dec. The first two are his situation, not our machinery, and the
  // third is ordinary unfinished work - each one was replaced by a sentence that asserted something
  // untrue about her or about what is running.
  for (const said of [
    "الطلب رفضه البنك ومحتاج حد يتابع.",
    "الرد رفضه المدير.",
  ]) {
    assertEquals(talksAboutMachinery(said), false, said);
    assertEquals(stripMachineryTalk(said).text, said, said);
  }
  const unfinished = "لسه مكملتش القراية، هكمّل بعد شوية.";
  assertEquals(stripEmptyPromise(unfinished, { jobRunning: false }).text, unfinished);
  assertEquals(stripEmptyPromise(unfinished, { jobRunning: false }).removed, false);
});

Deno.test("a reminder promise needs a row, or it is not made", () => {
  // The measured turn: «فكرني بعد عشر دقايق أشرب مياه» answered «هقولك بعد عشر دقايق تذكير، متقلقش» with
  // no row written. The promise is what he was relying on, so it is only true with a row behind it.
  const promised = "هقولك بعد عشر دقايق تذكير، متقلقش.";
  const without = stripUnbackedReminderPromise(promised, false);
  assert(without.phrase !== null, "the promise was not seen");
  assertEquals(without.replacedWhole, true);
  assertEquals(without.text, NO_REMINDER_ROW_SENTENCE);
  // What he reads instead does not promise anything, so the next turn cannot be read as one either.
  assertEquals(findReminderPromise(NO_REMINDER_ROW_SENTENCE), null);
  assert(!NO_REMINDER_ROW_SENTENCE.includes("هفكرك"), NO_REMINDER_ROW_SENTENCE);
  // The owner's words, 17 Dec: no promise in a different dress, and no masculine form for a woman
  // talking about herself. «مقدرتش» carries no gender; «مش قادر» does, and it was the first version.
  assert(!NO_REMINDER_ROW_SENTENCE.includes("أظبطه"), "the sentence promises again in another dress");
  assert(!/(?:^|[\s،.:؛!؟])قادر(?!ة)/u.test(NO_REMINDER_ROW_SENTENCE), "the sentence is a man talking about himself");

  // With the row behind it, the same sentence stands.
  assertEquals(stripUnbackedReminderPromise(promised, true).text, promised);
  assertEquals(stripUnbackedReminderPromise(promised, true).phrase, null);

  // The promise goes, the help stays.
  const mixed = "هفكرك بعد عشر دقايق. واشرب مياه كل ساعة، وده هيفرق معاك.";
  const kept = stripUnbackedReminderPromise(mixed, false);
  assert(kept.phrase !== null, "the promise in the second half was not seen");
  assert(!kept.text.includes("هفكرك"), kept.text);
  assert(kept.text.includes("اشرب مياه"), kept.text);
  assertEquals(kept.replacedWhole, false);

  // Not promises: talk about a reminder, an offer to tell him something, and a refusal.
  assertEquals(stripUnbackedReminderPromise("التذكير في الإعدادات بتاعة التطبيق.", false).phrase, null);
  assertEquals(stripUnbackedReminderPromise("هقولك على حاجة تفرق معاك.", false).phrase, null);
  assertEquals(stripUnbackedReminderPromise("مش هقدر أفكرك دلوقتي.", false).phrase, null);
  // The other shapes of the same promise.
  for (const said of ["هبعتلك تذكير بعد ساعة.", "هذكّرك بكرة الصبح.", "حفكرك الساعة ستة."]) {
    assert(findReminderPromise(said) !== null, `the promise was not seen: ${said}`);
  }
});
