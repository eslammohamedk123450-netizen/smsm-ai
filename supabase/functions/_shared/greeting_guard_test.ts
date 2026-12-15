// His ten openings, and the one reply that must never come back: a brief in place of a greeting.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { asksAboutWork, keepGreetingWarm, readGreeting, warmGreeting } from "./greeting_guard.ts";

const COLD = "مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟";
const COLDER = "أهلاً! إيه اللي محتاج نعمله النهاردة؟";

Deno.test("his own case: «مسا الفل ي حبي» never gets a work question", () => {
  const reply = keepGreetingWarm(COLD, "مسا الفل ي حبي", 15, 0);
  assertEquals(asksAboutWork(reply), false, `still a brief: ${reply}`);
  assert(reply.includes("حبي"), `the endearment is answered, not ignored: ${reply}`);
});

Deno.test("ten openings: greetings are protected, everything else passes through", () => {
  const cases: Array<{ his: string; greeting: boolean }> = [
    { his: "صباح الخير", greeting: true },
    { his: "مسا الفل ي حبي", greeting: true },
    { his: "ازيك يا سولينا", greeting: true },
    { his: "السلام عليكم", greeting: true },
    { his: "هاي", greeting: true },
    { his: "وحشتيني", greeting: true },
    { his: "عايز أشوف آخر كوميت في المشروع", greeting: false },
    { his: "الموقع واقف ومش عارف ليه", greeting: false },
    { his: "هههههه", greeting: false },
    { his: "تمام", greeting: false },
  ];
  for (const item of cases) {
    assertEquals(readGreeting(item.his).isGreeting, item.greeting, `misread: ${item.his}`);
    const reply = keepGreetingWarm(COLD, item.his, 15, 0);
    if (item.greeting) {
      assertEquals(asksAboutWork(reply), false, `a greeting got a brief: ${item.his} -> ${reply}`);
    } else {
      assertEquals(reply, COLD, `a non-greeting was rewritten: ${item.his}`);
    }
  }
});

Deno.test("a greeting answered warmly already is left alone", () => {
  const warm = "مسا النور 🌙 وإنت كمان يا حبي ❤️";
  assertEquals(keepGreetingWarm(warm, "مسا الفل ي حبي", 15), warm);
});

Deno.test("a greeting that also carries a request is not treated as a greeting", () => {
  const his = "صباح الخير، عايز أشوف آخر كوميت";
  assertEquals(readGreeting(his).isGreeting, false);
  assertEquals(keepGreetingWarm(COLD, his, 9), COLD);
});

Deno.test("each kind of greeting gets its own answer, not a mirror", () => {
  const say = (his: string, seed = 0) => warmGreeting(readGreeting(his), 15, seed);
  // A how-are-you is answered, not echoed.
  assert(/الحمد لله|أنا كويسة/.test(say("ازيك يا سولينا")), say("ازيك يا سولينا"));
  assert(!say("ازيك يا سولينا").includes("وإنت كمان ❤️"), "a how-are-you is not answered with a mirror");
  // A missed-you is answered in kind.
  assert(say("وحشتيني").includes("وحشتني"), say("وحشتيني"));
  // A salam has its own answer.
  assert(say("السلام عليكم").startsWith("وعليكم السلام"), say("السلام عليكم"));
  // A plain hello is a hello.
  assert(say("هاي").startsWith("أهلين"), say("هاي"));
});

Deno.test("the same greeting does not get the same line every time", () => {
  const variants = new Set([0, 1, 2, 3].map((seed) => warmGreeting(readGreeting("مسا الفل ي حبي"), 15, seed)));
  assertEquals(variants.size, 2, `one line for every time is a form letter: ${[...variants].join(" | ")}`);
});

Deno.test("both surfaces take the same guard", async () => {
  // One guard, both doors. The bot and the app must not answer the same greeting differently, and a
  // rule that lives on one surface is the bug this test exists to prevent.
  //
  // The router reaches the guard through reply_finalize.ts, which is the exit every door passes
  // through, so the assertion follows the call rather than the file it used to live in.
  const root = new URL("../", import.meta.url);
  const router = await Deno.readTextFile(new URL("ai-router/index.ts", root));
  const exit = await Deno.readTextFile(new URL("ai-router/reply_finalize.ts", root));
  const channel = await Deno.readTextFile(new URL("telegram-webhook/handler.ts", root));
  assert(router.includes("finalizeReply("), "the router does not pass through the shared exit");
  assert(exit.includes("keepGreetingWarm("), "the shared exit does not take the greeting guard");
  assert(channel.includes("keepGreetingWarm("), "the channel does not take the greeting guard");
});

Deno.test("every warm line answers the greeting, and none of them is a brief", () => {
  // The coordinator's proof that this was missing: one variant replaced with «مسا الفل 🌙 نشتغل على إيه
  // النهاردة؟» and the whole suite stayed green. The line he receives is data, so the test walks the
  // data - every kind of greeting, every variant a coin could pick, with the endearment he used.
  const greetings: Array<[string, string]> = [
    ["salam", "السلام عليكم يا حبي"],
    ["morning", "صباح الخير يا حبي"],
    ["evening", "مسا الفل يا حبي"],
    ["howareyou", "ازيك يا حبي"],
    ["missed", "وحشتيني يا حبي"],
    ["hello", "هاي يا حبي"],
  ];
  for (const [kind, his] of greetings) {
    const read = readGreeting(his);
    assertEquals(read.kind, kind, `«${his}» reads as ${read.kind}`);
    assert(read.endearment, `«${his}» carries no endearment`);
    // Every variant, not the one a coin happened to pick: the seed is the only thing that chooses.
    const lines = new Set<string>();
    for (let seed = 0; seed < 20; seed++) lines.add(warmGreeting(read, 20, seed));
    assert(lines.size >= 2, `${kind} has one line for every time, which is a form letter: ${[...lines].join(" | ")}`);
    for (const line of lines) {
      assertEquals(asksAboutWork(line), false, `${kind} answers a greeting with a brief: ${line}`);
      assert(line.includes("حبي"), `${kind} leaves his endearment hanging: ${line}`);
    }
  }
});
