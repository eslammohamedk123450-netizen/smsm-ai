// Whose company a question is about, decided once.
//
// On 14 Dec «الشركة بتاعتي اسمها ايه» was answered «Suly Technologies شركة اتأسست سنة 2025» - his own
// company, given the name of the company that makes her. Two cards answered company questions and the
// wrong one won. These assertions pin the resolution so a later card cannot take the question back.

import { assert, assertEquals } from "jsr:@std/assert";
import { answerCompanyTurn, companyTierFor } from "./company_tiers.ts";

const HIS = {
  name: "AD",
  field: "تسويق",
  departments: ["التسويق", "المبيعات"],
  employees: [],
};

Deno.test("his own company is answered from his record, never with Suly's name", () => {
  assertEquals(companyTierFor("الشركة بتاعتي اسمها ايه"), "his");
  const answer = answerCompanyTurn("الشركة بتاعتي اسمها ايه", HIS, null).answer ?? "";
  assert(answer.includes("AD"), `his record's name is missing: ${answer}`);
  assert(answer.includes("تسويق"), "his field is missing");
  assert(!answer.includes("Suly Technologies"), `his company was answered with Suly: ${answer}`);
});

Deno.test("a founding question with no company named is Suly's, and his own stays his", () => {
  assertEquals(companyTierFor("مين مؤسس الشركة؟"), "suly");
  assertEquals(companyTierFor("مين مؤسس شركتي"), "his");
});

Deno.test("the written form of the company's name is still a company question", () => {
  assertEquals(companyTierFor("كلمني عن Suly-Technologies"), "suly");
});

Deno.test("the detail line for his company does not point at Suly's company page", () => {
  const answer = answerCompanyTurn("تفاصيل اكتر", HIS, "his").answer ?? "";
  assert(!answer.includes("/company"), `his company's details were pointed at Suly's page: ${answer}`);
  assert(answer.includes("AD"), "the carried subject still answered about his company");
});
