// The evidence-denial line answers the question that was asked.
//
// Measured 20 Dec: an email-draft request ran gmail.search, the tool returned an error, and the person
// read «مش هبعتلك رقم مش متأكد منه» - a sentence about a number, on a turn that asked for a draft.

import { assertEquals } from "jsr:@std/assert@1";
import { withheldEvidenceText, WITHHELD_EVIDENCE_TEXT, WITHHELD_TEXT } from "./withheld.ts";

Deno.test("a question that asked for a number gets the number line", () => {
  for (const question of ["الدولار بكام النهاردة؟", "الحديد بكام النهاردة؟"]) {
    assertEquals(withheldEvidenceText(question), WITHHELD_EVIDENCE_TEXT, question);
  }
});

Deno.test("any other question gets a line that names no number", () => {
  for (const question of ["اكتبلي مسودة إيميل لصاحب الشقة", "الاجتماع بكرة الساعة كام؟", "أختي ساكنة فين؟"]) {
    assertEquals(withheldEvidenceText(question), WITHHELD_TEXT, question);
    assertEquals(/\d|رقم/u.test(withheldEvidenceText(question)), false, `a number word reached another topic: ${question}`);
  }
});

Deno.test("the turn asks the question, not the constant", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(source.includes("const deniedLine = withheldEvidenceText(latestUserMessage);"), true, "the evidence-denial line is not chosen by the question");
  assertEquals(source.includes("content = deniedLine;"), true, "the chosen line is not the one served");
});
