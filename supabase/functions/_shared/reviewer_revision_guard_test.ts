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

Deno.test("the reviewer is skipped only when it has nothing to check", async () => {
  const { reviewIsNeeded } = await import("./reviewer_revision_guard.ts");
  // A chat-shaped turn with no tool and no figure, date or source: nothing to review.
  assertEquals(reviewIsNeeded({ toolStepsRan: 0, answer: "إزيك؟ أنا بخير الحمد لله." }), false);
  // A tool ran: the reviewer stays.
  assertEquals(reviewIsNeeded({ toolStepsRan: 1, answer: "إزيك؟ أنا بخير الحمد لله." }), true);
  // The reply states a figure, a date or a source: the reviewer stays.
  assertEquals(reviewIsNeeded({ toolStepsRan: 0, answer: "السعر 54.01 جنيه" }), true);
  assertEquals(reviewIsNeeded({ toolStepsRan: 0, answer: "آخر نشرة 13 ديسمبر" }), true);
  assertEquals(reviewIsNeeded({ toolStepsRan: 0, answer: "شوف cbe.org.eg" }), true);
});
