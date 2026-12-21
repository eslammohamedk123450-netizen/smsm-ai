// The price sentence keeps its link, and a link nobody verified is still removed.
//
// Measured 21 Dec: the price sentence was composed with `(https://www.almasryalyoum.com/...)` and the person
// read «54.16 جنيه من almasryalyoum.com بتاريخ ٢٠ ديسمبر.» - the link gone, because stripForeignLinks only
// knows our own hosts and the official ones. A figure nobody can check is a claim, so the hosts whose pages
// this turn actually opened travel to the serving step beside `storageHosts`. Owner's ruling: the guard is
// untouched, and the exemption comes from the evidence rather than from a list of source names.

import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { withoutForeignLinks } from "./index.ts";

const reply = (content: string) => ({ response: { choices: [{ message: { content } }] } });
const textOf = (body: unknown): string =>
  ((body as { response?: { choices?: Array<{ message?: { content?: string } }> } }).response?.choices?.[0]?.message?.content) ?? "";

const PRICE_SENTENCE =
  "54.16 جنيه من almasryalyoum.com بتاريخ ٢٠ ديسمبر (https://www.almasryalyoum.com/news/details/1).";

Deno.test("a price sentence keeps the link its page was opened for", () => {
  const kept = textOf(withoutForeignLinks(reply(PRICE_SENTENCE), "", "", ["www.almasryalyoum.com"]));
  assertStringIncludes(kept, "https://www.almasryalyoum.com/news/details/1");
  assertStringIncludes(kept, "54.16");
});

Deno.test("a link to a host this turn did not verify is still removed", () => {
  const stripped = textOf(withoutForeignLinks(reply(PRICE_SENTENCE), "", "", []));
  assertEquals(stripped.includes("https://www.almasryalyoum.com"), false);
  const other = textOf(withoutForeignLinks(reply("شوف https://example.com/x"), "", "", ["www.almasryalyoum.com"]));
  assertEquals(other.includes("https://example.com"), false);
});

Deno.test("our own host is still allowed with nothing passed in", () => {
  const kept = textOf(withoutForeignLinks(reply("من هنا: https://solina.suly.cloud/chat/"), "", "", []));
  assertStringIncludes(kept, "solina.suly.cloud");
});
