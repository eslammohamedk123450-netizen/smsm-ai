// The price authority: one number, decided once, never invented.
import { agreedPriceLine, asksForPrice, priceQuestion, statedPrice, subjectOf } from "./price.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("price: a brief that states a price hands that exact number on", () => {
  assert(statedPrice("اعمل حملة للقميص بسعر نهائي 315 جنيه") === 315, "the stated price is read");
  assert(statedPrice("سعر البيع 450 ج.م") === 450, "the abbreviation is read too");
});

Deno.test("price: his own brief states none, so nothing is invented", () => {
  const brief = "جهّزوا حملة لقميص القطن الصيفي اللي عملتوه: تلات بوستات بالعامية المصرية، وفكرة صورة لكل بوست، وسعر نهائي بعد خصم عشرة في المية";
  assert(asksForPrice(brief), "the brief is about a price");
  assert(statedPrice(brief) === null, "and it states no number, so none is made up");
});

Deno.test("price: the desk line is a fact with one number in it", () => {
  const line = agreedPriceLine(315);
  assert(line.includes("315"), "the number is there");
  assert(line.includes("متحسبش سعر تاني"), "and the desk is told not to compute another");
  assert((line.match(/\d+/g) ?? []).length === 1, "the line carries exactly one number");
});

Deno.test("price: the question is one line, names the manager and the thing, and asks for the number", () => {
  const brief = "جهّزوا حملة لقميص القطن الصيفي اللي عملتوه: تلات بوستات، وسعر نهائي بعد خصم عشرة في المية";
  const question = priceQuestion("ماهر", subjectOf(brief));
  assert(!question.startsWith("ماهر"), "the manager name is not repeated inside the line");
  assert(question.includes("قميص القطن"), "the thing is named");
  assert(question.includes("السعر النهائي كام"), "the number is asked for");
  assert(!question.includes("\n"), "it is one line");
});
