import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { productChoices } from "./product_choices.ts";

const CONTEXT = [
  "حقائق كتبها صاحب الحساب بنفسه عن نفسه على صفحة حسابه، وطلب إنك تفتكرها:",
  "- «بشتغل على ستوديو مونتاج للفيديو»",
  "- «عندي تطبيق رفيق على جوجل بلاي»",
  "- «موقع الشركة suly.cloud»",
].join("\n");

Deno.test("his own work becomes the choices, in his words", () => {
  assertEquals(productChoices(CONTEXT), ["ستوديو الفيديو", "التطبيق", "الموقع"]);
});

Deno.test("a context that says nothing about his work offers no choices", () => {
  assertEquals(productChoices(""), []);
  assertEquals(productChoices("بيحب القهوة الصبح"), []);
});

Deno.test("one signal offers one choice, never a padded list", () => {
  assertEquals(productChoices("عندي تطبيق على جوجل بلاي"), ["التطبيق"]);
});

Deno.test("the list is capped", () => {
  assertEquals(productChoices(CONTEXT, 2).length, 2);
  assertEquals(productChoices(CONTEXT, 0).length, 0);
});
