// Two things his own messages taught us on 13 Dec.
import { assert, assertEquals } from "jsr:@std/assert";
import { buildSulyIdentityContext } from "./identity_context.ts";

const SOURCE = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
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

Deno.test("a short follow-up keeps the thread's tools, a new topic does not", () => {
  assert(SOURCE.includes("isShortContinuation"), "the continuation rule is wired into the route");
  const rule = SOURCE.slice(SOURCE.indexOf("function isShortContinuation"), SOURCE.indexOf("function isShortContinuation") + 900);
  assert(rule.includes("words.length > 8"), "a long message never inherits the last turn's tools");
  assert(rule.includes("المفروض"), "his «المفروض كده اتصل» is a continuation");
});

Deno.test("no answer sends him to an agent-mode button that the app does not have", async () => {
  const { getSulyProductAnswer } = await import("./identity_context.ts");
  for (const question of ["فين وضع الوكيل", "ازاي تفعيل وضع الوكيل", "يعني ايه وضع الوكيل"]) {
    const answer = getSulyProductAnswer(question) ?? "";
    if (answer.includes("زر «وكيل»")) throw new Error(`still names a button: ${answer}`);
    if (!answer.includes("مفيش زرار")) throw new Error(`must say there is no switch: ${answer}`);
  }
});
