import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

/**
 * The company intent has to be known before the identity card is considered.
 *
 * v310 shipped the company code and still answered «الشركة عملت ايه النهاردة؟» with the founding
 * year, because the card was asked first and it reads «الشركة» as a question about the company.
 * The unit tests cannot see that ordering - companyActionFor was already correct - so the order
 * is held here, against the router's own source.
 */

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("the company intent is computed before the identity answer", () => {
  const intent = source.indexOf("const companyIntent =");
  const identity = source.indexOf("const identityAnswer =");
  assertEquals(intent > 0, true, "the router no longer computes a company intent");
  assertEquals(identity > 0, true, "the router no longer computes an identity answer");
  assertEquals(
    intent < identity,
    true,
    "the company intent is computed after the identity answer, so the card answers a company question first",
  );
});

Deno.test("the identity card steps aside when the message is a company question", () => {
  const start = source.indexOf("const identityAnswer =");
  const end = source.indexOf(";", start);
  const statement = source.slice(start, end);
  assertEquals(
    statement.includes("!companyIntent"),
    true,
    "the identity answer no longer steps aside for a company question",
  );
});

Deno.test("the company action is the intent already computed", () => {
  assertEquals(
    source.includes("const companyAction = companyIntent;"),
    true,
    "the company action is computed a second time, which is how the two orders of the card and the company drifted apart",
  );
});
