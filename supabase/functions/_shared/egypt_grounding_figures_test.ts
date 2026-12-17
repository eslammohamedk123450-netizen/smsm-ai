// The figure list the price guard measures an answer against is the turn's own search.
//
// The list used to be a second search's, so an answer that carried the number the model had just read
// was dropped for not matching numbers it never saw. These tests hold the list to the pages the search
// returned: every row with a price becomes a figure with that row's url, and nothing else does.

import { figuresFromSearchResults } from "./egypt_grounding.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("a search row that states a price becomes a figure with its own url", () => {
  const figures = figuresFromSearchResults([
    { url: "https://twaslnews1.twaslnews.com/a", title: "سعر الدولار", content: "بنك نكست 53.59 جنيه للبيع" },
  ]);
  check(figures.length === 1, "the row's price did not become a figure: " + JSON.stringify(figures));
  check(figures[0].value.replace(/[,٬\s]/gu, "") === "53.59", "the figure is not the number the row states: " + figures[0].value);
  check(figures[0].url === "https://twaslnews1.twaslnews.com/a", "the figure lost the page it came from");
});

Deno.test("a row with no price, or with no page, is not a figure", () => {
  const figures = figuresFromSearchResults([
    { url: "https://example.com/news", title: "خبر", content: "البنك المركزي اجتمع اليوم" },
    { url: "", title: "سعر الدولار", content: "53.59 جنيه للبيع" },
    { title: "سعر الدولار", content: "53.59 جنيه للبيع" },
  ]);
  check(figures.length === 0, "a row that states no price, or has no page, became a figure: " + JSON.stringify(figures));
});

Deno.test("every priced row is offered, not only the first", () => {
  const figures = figuresFromSearchResults([
    { url: "https://a.example/1", title: "أ", content: "53.80 جنيه للبيع" },
    { url: "https://b.example/2", title: "ب", content: "53.64 جنيه للبيع" },
  ]);
  check(figures.length === 2, "only one of two priced rows was offered: " + JSON.stringify(figures));
  check(figures[1].url === "https://b.example/2", "the second figure carries the wrong page");
});
