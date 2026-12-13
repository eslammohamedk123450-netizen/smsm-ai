// One concrete next step, in his words: «ينفع أخليها أذكى من كده، تبقى زيك؟»
import { assertEquals, assert } from "jsr:@std/assert";
import { dropRepeatedOffer, lastOfferLine, looksLikeOffer } from "./next_step_offer.ts";
import { buildSulyIdentityContext } from "./identity_context.ts";

Deno.test("an offer to do the next thing is recognised, a question to him is not", () => {
  assert(looksLikeOffer("تحب أفتحلك آخر كوميت في المستودع ده؟"));
  assert(looksLikeOffer("أجهزلك مسودة الرد؟"));
  assert(looksLikeOffer("Want me to open the last commit?"));
  assert(!looksLikeOffer("إيه اسم المستودع اللي عايزه؟"), "asking him for information is not an offer");
  assert(!looksLikeOffer("عندي وصول لريبو واحد: smsm-ai."), "a fact is not an offer");
});

Deno.test("the offer is the closing line, and only when it closes the answer", () => {
  assertEquals(
    lastOfferLine("عندي وصول لريبو واحد: smsm-ai.\nتحب أفتحلك آخر كوميت فيه؟"),
    "تحب أفتحلك آخر كوميت فيه؟",
  );
  assertEquals(lastOfferLine("عندي وصول لريبو واحد: smsm-ai."), null);
});

Deno.test("two offers in a row do not happen: the second one comes off", () => {
  const previous = "عندي وصول لريبو واحد.\nتحب أفتحلك آخر كوميت فيه؟";
  const answer = "أيوه، عندي وصول.\nتحب أشوفلك آخر برانش؟";
  assertEquals(dropRepeatedOffer(answer, previous), "أيوه، عندي وصول.");
});

Deno.test("a first offer stands, and a fact with nothing behind it ends where it ends", () => {
  const previous = "أيوه، عندي وصول لريبو واحد: smsm-ai.";
  const answer = "أيوه، عندي وصول.\nتحب أفتحلك آخر كوميت فيه؟";
  assertEquals(dropRepeatedOffer(answer, previous), answer, "the first offer is the whole point");
  const fact = "المستودع اسمه smsm-ai وآخر تحديث 2026-12-09.";
  assertEquals(dropRepeatedOffer(fact, previous), fact);
});

Deno.test("the instruction she reads carries the rule, with its limits", () => {
  const text = JSON.stringify(buildSulyIdentityContext(false, { isOwner: true }, { canOfferAgentCard: false }));
  assert(text.includes("خطوة واحدة بس"), "one step, not a menu");
  assert(text.includes("ممنوع اقتراحين ورا بعض"), "never two in a row");
  assert(text.includes("ممنوع تنفّذ الاقتراح قبل ما يقول أيوه"), "a suggestion is not an action");
});
