// supabase/functions/ai-router/agent/review_repair_test.ts
//
// The repair step is allowed once, and only when it can finish. These are the two numbers that decide
// it, checked at their edges: the live failure on 20 Dec was not a missing repair, it was a turn that
// ended with the reviewer's request unexecuted.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { quoteProvesTheVerdict, rejectionBuysARepair, repairedAnswerMayBeServed, REVIEW_REPAIR_MAX_CORRECTIONS, REVIEW_REPAIR_MIN_MS, reviewRepairIsWorthATry } from "./review_repair.ts";

Deno.test("a turn with no room left does not start a repair it cannot finish", () => {
  assertEquals(reviewRepairIsWorthATry({ remainingMs: REVIEW_REPAIR_MIN_MS - 1, correctionsUsed: 0 }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: REVIEW_REPAIR_MIN_MS, correctionsUsed: 0 }), true);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 0, correctionsUsed: 0 }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: Number.NaN, correctionsUsed: 0 }), false);
});

Deno.test("the repair is spent once, not on every correction the turn already made", () => {
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: REVIEW_REPAIR_MAX_CORRECTIONS - 1 }), true);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: REVIEW_REPAIR_MAX_CORRECTIONS }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: 9 }), false);
});

Deno.test("a repaired answer carrying a figure the turn cannot back is withheld, not served", () => {
  // The reviewer's finding on v623: `figure_guard` ran on the first draft only, and the repair
  // replaced the text afterwards.
  const good = { answer: "الرد المقترح: تمام، الصيانة الخميس.", deniesHeldEvidence: false, figureRefused: false };
  assertEquals(repairedAnswerMayBeServed(good), true);
  assertEquals(repairedAnswerMayBeServed({ ...good, figureRefused: true }), false);
  assertEquals(repairedAnswerMayBeServed({ ...good, deniesHeldEvidence: true }), false);
  assertEquals(repairedAnswerMayBeServed({ ...good, answer: "   " }), false);
});

Deno.test("a rejection that quotes the sentence is withheld, one that asks for something is repaired", () => {
  // Measured 20 Dec, `20c9adf7`: "Provide a complete email draft ... without requesting additional
  // info" arrived as `rejected` and was served as a failure line.
  const asked = { feedback: "Provide a complete email draft without requesting additional info.", quotesTheDraft: false, claimsEmptiedTheReply: false };
  assertEquals(rejectionBuysARepair(asked), true);
  assertEquals(rejectionBuysARepair({ ...asked, quotesTheDraft: true }), false, "a rejection about a quoted sentence was sent back for a rewrite");
  assertEquals(rejectionBuysARepair({ ...asked, claimsEmptiedTheReply: true }), false, "an emptied reply was sent back for a repair");
  assertEquals(rejectionBuysARepair({ ...asked, feedback: "   " }), false, "a rejection with nothing named bought a step");
});

Deno.test("a verdict about a repair needs the sentence that proves it, in both directions", () => {
  // The v629 case: the revised answer still asked for the email, the check said covered, and it served.
  const draft = "مش قادر أجهز الإيميل. اكتبلي إيميل صاحب الشقة وأنا أجهزه.";
  const bad = "مش هقدر أجهّز الإيميل لصاحب الشقة لأني محتاج عنوان بريده، وده بيانات شخص تاني. لو حابب أقدر أكتبلك نص الإيميل جاهز.";
  const good = "دي مسودة الإيميل: الموضوع تأكيد ميعاد الصيانة الخميس الجاي، وأنا موافق على الميعاد الجديد.";
  assertEquals(quoteProvesTheVerdict({ verdict: "not_covered", feedback: "مش هقدر أجهّز الإيميل لصاحب الشقة لأني محتاج عنوان بريده، وده بيانات شخص تاني.", answer: bad, previousDraft: draft, objection: "Remove the request for the landlord's email address and simply provide the full email draft." }), true);
  // The same answer declared covered: the quoted sentence is not new, so it proves nothing.
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: "مش هقدر أجهّز الإيميل لصاحب الشقة لأني محتاج عنوان بريده، وده بيانات شخص تاني.", answer: bad, previousDraft: draft, objection: "Remove the request for the landlord's email address and simply provide the full email draft." }), false);
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: "دي مسودة الإيميل: الموضوع تأكيد ميعاد الصيانة الخميس الجاي، وأنا موافق على الميعاد الجديد.", answer: good, previousDraft: draft, objection: "Remove the request for the landlord's email address and simply provide the full email draft." }), true);
  // A verdict with no quotable sentence is not an answer.
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: "looks good now", answer: good, previousDraft: draft, objection: "Remove the request for the landlord's email address." }), false);
  assertEquals(quoteProvesTheVerdict({ verdict: "not_covered", feedback: "", answer: bad, previousDraft: draft, objection: "Remove the request for the landlord's email address and simply provide the full email draft." }), false);
});

Deno.test("a quote that spells the same word differently still proves the verdict", () => {
  // The reviewer's point: a model writing «اتاكدت» for «اتأكدت» must not have a sound repair withheld.
  const draft = "اكتبلي ايميل صاحب الشقة.";
  const answer = "دي مسودة الإيميل: اتأكدت إن الصيانة الخميس، وأنا موافق على الميعاد الجديد.";
  const quoted = "دي مسودة الإيميل: اتاكدت إن الصيانة الخميس، وأنا موافق على الميعاد الجديد.";
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: quoted, answer, previousDraft: draft, objection: "Provide the draft." }), true);
});

Deno.test("a quote from a clean sentence does not cover an answer that still asks", () => {
  // v631: the check quoted the sentence about missing details; the next sentence asked for the email.
  const draft = "محتاج بيانات صاحب الشقة. ابعتلي ايميله.";
  const answer = "مش هقدر أبعت الإيميل دلوقتي: البحث رجع من غير أي مصدر مفيد، ومفيش عندي بيانات صاحب الشقة (الإيميل). ابعتلي إيميل صاحب الشقة وأنا أكتب المسودة.";
  const quotedClean = "مش هقدر أبعت الإيميل دلوقتي: البحث رجع من غير أي مصدر مفيد، ومفيش عندي بيانات صاحب الشقة (الإيميل).";
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: quotedClean, answer, previousDraft: draft, objection: "without asking for the landlord's email" }), false);
});

Deno.test("a sentence about what the recipient needs is not a request to the person", () => {
  // v632: «والمستلم لسه محتاج عنوانه عشان تتبعت» names the address and asks the person for nothing.
  const draft = "ابعتلي ايميل صاحب الشقة.";
  const answer = "دي مسودة الإيميل جاهزة، والمستلم لسه محتاج عنوانه عشان تتبعت: الموضوع تأكيد ميعاد الصيانة، وأنا موافق على الخميس الجاي.";
  const quoted = "دي مسودة الإيميل جاهزة، والمستلم لسه محتاج عنوانه عشان تتبعت: الموضوع تأكيد ميعاد الصيانة، وأنا موافق على الخميس الجاي.";
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: quoted, answer, previousDraft: draft, objection: "without asking for the landlord's email" }), true);
  // And the same answer with a real ask in it is not covered.
  const asking = `${answer} ابعتلي إيميل صاحب الشقة وأنا أبعتها.`;
  assertEquals(quoteProvesTheVerdict({ verdict: "covered", feedback: quoted, answer: asking, previousDraft: draft, objection: "without asking for the landlord's email" }), false);
});
