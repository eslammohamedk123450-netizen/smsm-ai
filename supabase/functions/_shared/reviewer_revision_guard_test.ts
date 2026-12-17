import { assertEquals } from "jsr:@std/assert";
import { introducedClaims, revisionIsFaithful } from "./reviewer_revision_guard.ts";

const draft = "مش عندي سعر النهاردة بالظبط. آخر نشرة من البنك المركزي بتاريخ 13 ديسمبر 2026 كانت 54.01 جنيه.";
const rows = ["https://www.cbe.org.eg/ar/press - 13 ديسمبر 2026 - 54.01"];

Deno.test("a revision that only shortens or reorders is faithful", () => {
  assertEquals(revisionIsFaithful("آخر نشرة من البنك المركزي 13 ديسمبر 2026 كانت 54.01 جنيه.", { draft, rows }), true);
  assertEquals(revisionIsFaithful("مش عندي سعر النهاردة.", { draft, rows }), true);
});

Deno.test("the invented figure the reviewer wrote on 16 Dec is refused", () => {
  // «الدولار النهاردة تقريبًا حوالي 48.50 جنيه في البنك المركزي»
  const revised = "الدولار النهاردة تقريبًا حوالي 48.50 جنيه في البنك المركزي.";
  const claims = introducedClaims(revised, { draft, rows });
  assertEquals(claims.some((claim) => claim.kind === "figure" && claim.value === "48.50"), true);
  assertEquals(revisionIsFaithful(revised, { draft, rows }), false);
});

Deno.test("a new date, a new source, or a figure in another notation are all refused", () => {
  const kinds = introducedClaims("السعر 54,01 يوم 14 ديسمبر", { draft, rows }).map((claim) => claim.kind);
  assertEquals(kinds.includes("date"), true);
  // The day number travels with the date it belongs to, and 54,01 is the draft's own 54.01.
  assertEquals(kinds.includes("figure"), true);
  assertEquals(introducedClaims("السعر 54,01", { draft, rows }).length, 0);
  // The URL and the domain inside it are one claim about one source, so the kinds are read as a set.
  assertEquals([...new Set(introducedClaims("شوف https://example.com/price", { draft, rows }).map((claim) => claim.kind))], ["source"]);
  assertEquals([...new Set(introducedClaims("شوف example.com", { draft, rows }).map((claim) => claim.kind))], ["source"]);
  // 54,01 is the same figure as 54.01, so it is not new.
  assertEquals(introducedClaims("السعر 54,01", { draft, rows }).length, 0);
});

Deno.test("a number the draft wrote in words is not new when the revision writes it in digits", () => {
  // The turn of 16 Dec 23:44Z: the reply said «وبعد عشر دقايق هذكرك» and the revision «10 دقايق» was
  // refused as figure:10, then the turn failed review for not mentioning the ten-minute delay.
  const draft = "تمام، هفكرك تشرب مياه. وبعد عشر دقايق هذكرك.";
  const revised = "تمام، هفكرك تشرب مياه. وبعد 10 دقايق هذكرك.";
  const introduced = introducedClaims(revised, { draft, rows: [] });
  assertEquals(introduced, [], `a number already in the draft was called new: ${JSON.stringify(introduced)}`);
});

Deno.test("a figure that is genuinely new is still refused", () => {
  const draft = "هذكرك بعد عشر دقايق.";
  const revised = "هذكرك بعد 10 دقايق، وسعر الدولار 48.50 جنيه.";
  const introduced = introducedClaims(revised, { draft, rows: [] });
  assertEquals(introduced.map((claim) => `${claim.kind}:${claim.value}`), ["figure:48.50"]);
});

Deno.test("Arabic-Indic digits compare equal to the same number in ASCII", () => {
  const introduced = introducedClaims("بعد ١٠ دقايق", { draft: "بعد 10 دقايق", rows: [] });
  assertEquals(introduced, []);
});
