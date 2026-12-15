// The streamed answer is the JSON answer, character for character.
//
// Why this file exists: the sentence gate finalises each sentence separately, so a guard that is
// meant to run once per turn can run once per sentence. On 15 Dec that shipped as a duplicated
// answer («ازيك» -> «أنا كويسة، إنت عامل إيه النهاردة؟أنا كويسة، إنت عامل إيه النهاردة؟») and as a
// greeting answered twice, while the JSON path stayed correct. The unit tests of each guard were
// green; the claim that failed was "the stream is the same answer", and nothing asserted it.
//
// These eight cases are the ones that were actually measured. The property is parity, not the
// behaviour of any single guard: whatever the guards decide, both doors must say the same thing.
//
// Run with: deno test --allow-read supabase/functions/ai-router/sentence_gate_parity_test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSentenceGate, finalizeReply, type ReplyDoor } from "./reply_finalize.ts";

interface Case {
  /** What he wrote. */
  his: string;
  /** A reply a model could plausibly write. */
  model: string;
  /** Why this case is here. */
  note: string;
}

const CASES: Case[] = [
  { his: "مساء الفل يا حبي", model: "مسا النور يا حبي. تحب نشتغل على إيه النهاردة؟", note: "greeting plus a work question in a second sentence" },
  { his: "مساء الفل يا حبي", model: "مساء الفل، إيه اللي تحب نشتغل عليه النهاردة؟", note: "greeting answered cold in one sentence" },
  { his: "ازيك", model: "تمام. نشتغل على إيه؟", note: "how-are-you answered cold in two sentences" },
  { his: "صباح الخير، عايز أشوف آخر إيميل", model: "صباح النور. آخر إيميل من كريم، امبارح.", note: "a greeting that carries a request is not a greeting" },
  { his: "وحشتيني؟", model: "أنا كمان وحشتني.", note: "missed-you answered in kind" },
  { his: "المشروع وصل فين؟", model: "زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.", note: "an invented attribution is removed, the answer stays" },
  { his: "المشروع وصل فين؟", model: "أهلاً بيك، أنا سولينا مساعدتك الذكية. المشروع واقف عند خطوة الاختبار.", note: "an unasked introduction is removed" },
  { his: "قولي حاجة حلوة", model: "إنت بتعمل حاجة كبيرة. خليني أقولك حاجة: كل يوم بتقرب.", note: "an ordinary warm answer is returned byte-identical" },
];

/** Push the whole reply through the gate in fixed-size chunks, as a token stream would. */
function streamed(his: string, model: string, chunk: number, door: ReplyDoor = "app"): string {
  const gate = createSentenceGate({ hisMessage: his, door });
  let out = "";
  for (let i = 0; i < model.length; i += chunk) out += gate.push(model.slice(i, i + chunk)).emitText;
  out += gate.finish().emitText;
  return out;
}

for (const c of CASES) {
  Deno.test(`parity: ${c.note}`, () => {
    const json = finalizeReply(c.model, { hisMessage: c.his, door: "app" });
    const stream = streamed(c.his, c.model, 5);
    assertEquals(stream, json, `the stream and the JSON answer differ\n  his:    ${c.his}\n  model:  ${c.model}\n  json:   ${json}\n  stream: ${stream}`);
  });
}

Deno.test("parity does not depend on how the stream is chunked", () => {
  for (const c of CASES) {
    const first = streamed(c.his, c.model, 1);
    for (const chunk of [2, 3, 5, 20, 400]) {
      assertEquals(streamed(c.his, c.model, chunk), first, `chunk size ${chunk} changes the answer for: ${c.note}`);
    }
  }
});
