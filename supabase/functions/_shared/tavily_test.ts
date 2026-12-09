import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { searchQueryFromMessage } from "./tavily.ts";


Deno.test("search query: the instruction words are stripped, the subject stays", () => {
  assertEquals(
    searchQueryFromMessage("ابحث في الويب الآن عن سعر البيتكوين بالدولار الأمريكي وقول لي الرقم الحالي بالضبط"),
    "سعر البيتكوين بالدولار الأمريكي",
  );
  assertEquals(
    searchQueryFromMessage("search the web for bitcoin price today and tell me the number"),
    "bitcoin price today",
  );
});

Deno.test("search query: a bare subject is left alone, and an empty strip keeps the sentence", () => {
  assertEquals(searchQueryFromMessage("سعر الدولار النهاردة"), "سعر الدولار النهاردة");
  assertEquals(searchQueryFromMessage("ابحث"), "ابحث");
});
