import { countObserved } from "./observed.ts";

Deno.test("a list read reports how many came back", () => {
  if (countObserved([]) !== 0) throw new Error("an empty list is a real zero and must stay one");
  if (countObserved([{ id: "a" }, { id: "b" }]) !== 2) throw new Error("two items must count two");
  if (countObserved({ messages: [{}, {}, {}] }) !== 3) throw new Error("messages must be counted");
  if (countObserved({ data: { items: [{}] } }) !== null) throw new Error("a nested object is not the count");
  if (countObserved({ items: [{}, {}] }) !== 2) throw new Error("items must be counted");
});

Deno.test("a shape we cannot count is null, never zero", () => {
  for (const unreadable of [null, undefined, "some text", 42, {}, { data: { estimate: 5 } }]) {
    if (countObserved(unreadable) !== null) {
      throw new Error(`an uncountable answer must be null, got ${String(countObserved(unreadable))} for ${JSON.stringify(unreadable)}`);
    }
  }
});
