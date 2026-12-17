// supabase/functions/_shared/draft_voice_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { DRAFT_CLOSE, DRAFT_OPEN, draftInHisVoice } from "./draft_voice.ts";

Deno.test("a draft in his voice is his gender", () => {
  // The measured draft: an email to his manager, right everywhere except one word.
  const reply = `${DRAFT_OPEN}\nأهلاً، أنا محتاجة رأيك ومساعدتك في موضوع الشغل. اللي محتاجه منك قرار سريع، وأنا عارف إن وقتك ضيق.\n${DRAFT_CLOSE}`;
  const result = draftInHisVoice(reply);
  assert(result.changed.length > 0, "the feminine form in his draft was not seen");
  assert(result.text.includes("أنا محتاج رأيك"), `the draft kept her gender: ${result.text}`);
  // The rest of the draft is untouched, including his own masculine words.
  assert(result.text.includes("اللي محتاجه منك قرار سريع"), result.text);
  assert(result.text.includes("أنا عارف إن وقتك ضيق"), result.text);
  // The markers are machinery and never reach a person.
  assert(!result.text.includes(DRAFT_OPEN) && !result.text.includes(DRAFT_CLOSE), result.text);
});

Deno.test("the shapes the owner named all turn to his voice", () => {
  for (const [said, want] of [
    ["أنا محتاجة وقت.", "أنا محتاج وقت."],
    ["أنا قادرة أخلصها بكرة.", "أنا قادر أخلصها بكرة."],
    ["أنا عارفة إن ده صعب.", "أنا عارف إن ده صعب."],
    ["أنا متأكدة من الرقم.", "أنا متأكد من الرقم."],
  ]) {
    const result = draftInHisVoice(`${DRAFT_OPEN}\n${said}\n${DRAFT_CLOSE}`);
    assert(result.text.includes(want), `${said} came out as ${result.text}`);
  }
});

Deno.test("nothing outside the draft block is touched", () => {
  // A feminine noun keeps its own gender, and an ordinary sentence about her is not a draft.
  const reply = `الشركة محتاجة وقت قبل ما ترد.\n${DRAFT_OPEN}\nأنا محتاجة رأيك.\n${DRAFT_CLOSE}\nولو تحب أعدلها.`;
  const result = draftInHisVoice(reply);
  assert(result.text.includes("الشركة محتاجة وقت"), `a noun was given his gender: ${result.text}`);
  assert(result.text.includes("أنا محتاج رأيك"), result.text);
});

Deno.test("a reply with no draft block is returned exactly as it was", () => {
  const said = "عشان تعمل قايمة محتاجة تحدد شوية حاجات، وأنا محتاجة أعرف الأولويات.";
  assertEquals(draftInHisVoice(said).text, said);
  assertEquals(draftInHisVoice(said).changed.length, 0);
});
