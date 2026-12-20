// Two things his own messages taught us on 13 Dec.
import { assert, assertEquals } from "jsr:@std/assert";
import { buildSulyIdentityContext } from "./identity_context.ts";
import { classifyIntent } from "./intent_classifier.ts";
import { chooseTurnExecutionMode, isShortContinuation } from "../ai-router/agent/turn_execution_mode.ts";

const SKILLS = await Deno.readTextFile(new URL("../ai-router/agent/skill_tools.ts", import.meta.url));

Deno.test("the Telegram surface never sends him to a switch he cannot press", () => {
  const context = buildSulyIdentityContext(false, { isOwner: true }, { canOfferAgentCard: false });
  const text = JSON.stringify(context);
  assert(!text.includes("يفتح التطبيق ويشغّله"), "the old line sent him to the app");
  assert(text.includes("إيه اللي وقفك"), "the honest line says what stopped her");
  assert(text.includes("ممنوع تقول له يشغّل وضع الوكيل"), "and forbids the switch instruction");
});

Deno.test("the GitHub family hears how his voice note spells «المستودع»", () => {
  assert(SKILLS.includes("مستوضع"), "«المستوضع» must reach the GitHub family");
  for (const said of ["طيب ايه المستوضع اللي تقدر توصل اليه", "هات المستودع بتاعي", "اخر ريبو"]) {
    assert(/(?:جيت\s*هاب|ريبو|مستودع|مستوضع)/u.test(said), said);
  }
});

/**
 * The rule this test used to read for: a short follow-up keeps the thread's tools, a long message or a
 * new topic does not.
 *
 * It used to slice index.ts between `function isShortContinuation` and +900 characters and assert the
 * slice contained "words.length > 8" and "المفروض". That is a test of where the words are written, not
 * of what they do: a rule that returns true for everything, or a length limit raised to a thousand,
 * kept it green. The function is exported now, so it is called.
 *
 * `requestedMode: "auto"` on purpose: an absent mode is a different question (and a different finding
 * today), and this test is about the continuation arm, not about what a missing mode means.
 */
function modeFor(text: string, previous: string[]): "chat" | "agent" {
  return chooseTurnExecutionMode({
    requestedMode: "auto",
    chatWorkCall: false,
    plainChat: true,
    internalBrainCall: false,
    intent: classifyIntent(text).intent,
    hasConnectorRequest: false,
    hasAttachments: false,
    latestUserMessage: text,
    previousUserMessages: previous,
  });
}

Deno.test("a short follow-up keeps the thread's tools, a new topic does not", () => {
  // «المفروض كده اتصل» was a real message that fell out of a GitHub thread and got answered in prose.
  assertEquals(isShortContinuation("المفروض كده اتصل"), true, "his own follow-up is no longer a continuation");
  assertEquals(
    modeFor("المفروض كده اتصل", ["شوف آخر رسالة على Gmail"]),
    "agent",
    "a follow-up to a turn that needed work fell back to plain chat",
  );
  // Was "chat": a follow-up after a turn that needed nothing inherited nothing. The loop opens for
  // every turn now (20 Dec), so the follow-up enters it and the model decides what it needs.
  assertEquals(
    modeFor("المفروض كده اتصل", ["صباح الخير يا سولي"]),
    "agent",
    "a short follow-up did not enter the loop",
  );
  // A long message never inherits the last turn's tools, whatever it opens with.
  const long = "المفروض كده اتصل بصاحب الشقة وقوله إن البويلر مش شغال خالص من امبارح بالليل";
  assertEquals(long.split(/\s+/).filter(Boolean).length > 8, true, "the long case must really be longer than eight words");
  assertEquals(isShortContinuation(long), false, "a long message was read as a continuation");
  // Was "chat". A long message is still not a continuation, and it still enters the loop - the two
  // facts stopped being the same fact when the loop stopped depending on the sentence.
  assertEquals(modeFor(long, ["شوف آخر رسالة على Gmail"]), "agent", "a long message did not enter the loop");
  // And a short sentence about something else is not a continuation either.
  assertEquals(isShortContinuation("إيه رأيك في الفيلم"), false, "a new topic was read as a continuation");
});
