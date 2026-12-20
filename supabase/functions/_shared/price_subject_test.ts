import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isTooOld, priceSubjectFor } from "./price_subject.ts";

// Measured on v607, 20 Dec: «الدولار بكام النهاردة» came back «CIB ٥٢.٠٢/٥٢.١٢» with a source dated
// 2026-09-30 - eighty-one days old, printed beside the word «النهاردة». One window for every price made
// iron's month the judge of a currency's day.

Deno.test("a currency question is a currency question", () => {
  for (const q of ["الدولار بكام النهاردة؟", "سعر الدولار النهاردة", "اليورو بكام؟", "سعر الصرف النهاردة", "كام الدولار مقابل الجنيه"]) {
    assertEquals(priceSubjectFor(q).subject, "currency", q);
    assertEquals(priceSubjectFor(q).maxAgeDays, 2, q);
  }
});

Deno.test("a daily commodity is a daily commodity, and its week is shorter than a material's month", () => {
  assertEquals(priceSubjectFor("الطماطم بكام النهاردة؟").subject, "daily");
  assertEquals(priceSubjectFor("الطماطم بكام؟").maxAgeDays, 7);
  assertEquals(priceSubjectFor("سعر الحديد النهاردة").subject, "materials");
  assertEquals(priceSubjectFor("سعر الحديد النهاردة").maxAgeDays, 30);
  assert(priceSubjectFor("الطماطم بكام؟").maxAgeDays! < priceSubjectFor("الأسمنت بكام؟").maxAgeDays!);
});

Deno.test("an announced price has no age: a decree does not go stale between decrees", () => {
  assertEquals(priceSubjectFor("أنبوبة البوتاجاز بكام؟").subject, "announced");
  assertEquals(priceSubjectFor("أنبوبة البوتاجاز بكام؟").maxAgeDays, null);
  assertEquals(priceSubjectFor("سعر الكهرباء للشرائح").maxAgeDays, null);
});

Deno.test("fuel is an announced price, not a daily one: 22.25 is decision 244/2026 until 31 March 2027", () => {
  // The window follows what moves the price, not what moves the word. A ten-day-old 92 price is still the
  // price, and refusing it would be the mirror of the v607 defect.
  for (const q of ["البنزين بكام النهاردة؟", "سعر السولار النهاردة", "الكيروسين بكام؟"]) {
    assertEquals(priceSubjectFor(q).subject, "announced", q);
    assertEquals(priceSubjectFor(q).maxAgeDays, null, q);
  }
  assertEquals(priceSubjectFor("الطماطم بكام؟").subject, "daily");
});

Deno.test("a word is matched as a word: «لبن» does not live inside «البنزين»", () => {
  // The first draft matched by substring and put fuel back in the daily class - the class the parent had just
  // moved it out of - because «البنزين» contains «لبن». The article is lifted off the token instead.
  assertEquals(priceSubjectFor("البنزين بكام النهاردة؟").subject, "announced");
  assertEquals(priceSubjectFor("اللبن بكام؟").subject, "daily");
  assertEquals(priceSubjectFor("لبن بكام؟").subject, "daily");
  assertEquals(priceSubjectFor("الخضروات بكام النهاردة؟").subject, "daily");
  assertEquals(priceSubjectFor("أسعار اللحوم النهاردة").subject, "daily");
  assertEquals(priceSubjectFor("سكرتير الشركة كام؟").subject, "unknown");
});

Deno.test("the unknown window is recorded as a caution, not as a rule about prices", () => {
  const out = priceSubjectFor("بكام ده؟");
  assertEquals(out.basis, "caution");
  assertEquals(priceSubjectFor("الطماطم بكام؟").basis, "rule");
});

Deno.test("a currency named with a commodity is still a currency question", () => {
  assertEquals(priceSubjectFor("سعر الدولار والذهب النهاردة").subject, "currency");
});

Deno.test("a price question with no subject keeps the narrow window", () => {
  const out = priceSubjectFor("بكام ده؟");
  assertEquals(out.subject, "unknown");
  assertEquals(out.maxAgeDays, 3);
});

Deno.test("age is measured in days, and a decree price is never too old", () => {
  assert(isTooOld("2026-09-30", "2026-12-20", 2), "81 days passed a currency's window");
  assert(!isTooOld("2026-12-19", "2026-12-20", 2), "yesterday failed a currency's window");
  assert(!isTooOld("2026-12-18", "2026-12-20", 2), "two days ago failed a currency's window");
  assert(isTooOld("2026-12-01", "2026-12-20", 7), "19 days passed a commodity's week");
  assert(!isTooOld("2026-11-25", "2026-12-20", 30), "25 days failed a material's month");
  assert(!isTooOld("2020-01-01", "2026-12-20", null), "an announced price was called stale");
  // A row with no date is not judged here: the answer already has to say it carries no date.
  assert(!isTooOld("", "2026-12-20", 2));
});
