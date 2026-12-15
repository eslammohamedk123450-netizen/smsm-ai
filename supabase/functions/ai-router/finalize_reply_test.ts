/**
 * The exit guards, driven with real sentences.
 *
 * The router cannot be started in a test - it is Deno.serve talking to Supabase and to vendors - so
 * the repo's other tests assert on index.ts as text. That proves a call site exists, and the first
 * person to move the call site keeps a green suite and loses the guard.
 *
 * These tests do not read index.ts. They call finalizeReply with a reply a model could have written
 * and with the words he actually sent, and they check what a person would read. The property being
 * measured is "the guards run on a reply that came from a door other than Telegram", which is what
 * the change is for.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { finalizeReply } from "./reply_finalize.ts";

/** What he wrote, in the words he used. */
const HIS_WORDS = "اصل المشروع واقف عند حتة معينة";

Deno.test("an unasked self-introduction is removed on a door that is not Telegram", () => {
  const said = finalizeReply("أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.", {
    hisMessage: HIS_WORDS,
    door: "site",
  });
  assertEquals(said, "المشروع واقف عند خطوة الاختبار.");
});

Deno.test("an invented attribution is removed and the answer around it stays", () => {
  const said = finalizeReply("زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.", {
    hisMessage: HIS_WORDS,
    door: "site",
  });
  assertEquals(said.includes("زي ما قلت"), false, `a claim about him survived: ${said}`);
  assert(said.includes("المشروع واقف عند خطوة الاختبار"), `the answer around it stays: ${said}`);
});

Deno.test("an attribution his own words carry is kept", () => {
  const his = "قلتلك المشروع واقف عند خطوة الاختبار";
  const said = finalizeReply("زي ما قلت، المشروع واقف عند خطوة الاختبار.", {
    hisMessage: his,
    hisWords: his,
    door: "site",
  });
  assert(said.includes("زي ما قلت"), `a true attribution was removed: ${said}`);
});

Deno.test("a greeting still gets a greeting through the same exit", () => {
  const his = "مسا الفل ي حبي";
  const said = finalizeReply("مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟", {
    hisMessage: his,
    door: "telegram",
  });
  assertEquals(/نشتغل على/.test(said), false, `a brief came back: ${said}`);
  assert(said.includes("حبي"), `the endearment is answered: ${said}`);
});

Deno.test("an ordinary answer is returned exactly as the model wrote it", () => {
  const text = "المشروع واقف عند خطوة الاختبار، والخطوة اللي بعدها النشر.";
  assertEquals(finalizeReply(text, { hisMessage: HIS_WORDS, door: "telegram" }), text);
});

Deno.test("the door does not change the answer", () => {
  // The same person is on the other end whichever door she answers on. If a guard ever starts
  // behaving differently by door, this fails and the difference has to be argued for.
  const text = "أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.";
  const site = finalizeReply(text, { hisMessage: HIS_WORDS, door: "site" });
  const telegram = finalizeReply(text, { hisMessage: HIS_WORDS, door: "telegram" });
  const app = finalizeReply(text, { hisMessage: HIS_WORDS, door: "app" });
  assertEquals(site, telegram);
  assertEquals(app, telegram);
});

Deno.test("a second pass changes nothing", () => {
  // The Telegram handler runs its own copy of these guards before the reply reaches the router, so on
  // that door the router's pass is the second one. A guard that is not idempotent would eat a second
  // sentence there and only there, which is exactly the kind of difference nobody would notice.
  const texts = [
    "أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.",
    "زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.",
    "مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟",
    "المشروع واقف عند خطوة الاختبار، والخطوة اللي بعدها النشر.",
  ];
  for (const text of texts) {
    const once = finalizeReply(text, { hisMessage: HIS_WORDS });
    assertEquals(finalizeReply(once, { hisMessage: HIS_WORDS }), once, `not idempotent: ${text}`);
  }
});

Deno.test("the router's exit is this function, and the guards are not also written out there", async () => {
  // The behaviour above is measured on the function; this one line is the wiring, and it is the same
  // shape the repo's other nine router tests use. It reads index.ts as text on purpose: the router
  // cannot be started in a test. What it can catch is the two ways this rots - the call site moved, or
  // a guard copied back into index.ts next to it.
  const router = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(router.includes("finalizeReply(message.content,"), "the exit no longer calls finalizeReply");
  for (const guard of ["stripUnsolicitedIdentity(", "stripUnsupportedAttribution(", "keepGreetingWarm("]) {
    assertEquals(router.includes(guard), false, `${guard} is written out in index.ts as well as in the guard`);
  }
});
