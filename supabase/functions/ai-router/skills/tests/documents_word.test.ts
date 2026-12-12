// Word: the three things the upstream docx skill names that a fixed A4 portrait page cannot do -
// a US Letter page, a landscape page, and a table of contents that Word fills in itself.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

Deno.test("document.word: US Letter reaches the page size", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.word",
    { title: "تقرير", content: "# القسم الأول\nنص.", page_size: "letter" },
    ctx,
  );
  assert(result.ok, result.text);
  const xml = latin1(capture.uploads.at(-1)!.bytes);
  assert(xml.includes('w:w="12240"'), "the page is not US Letter");
  assert(xml.includes('w:h="15840"'), "the page is not US Letter");
});

Deno.test("document.word: landscape turns the page and says so", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.word",
    { title: "جدول", content: "نص.", orientation: "landscape" },
    ctx,
  );
  assert(result.ok, result.text);
  const xml = latin1(capture.uploads.at(-1)!.bytes);
  assert(xml.includes('w:orient="landscape"'), "the page is not landscape");
  assert(xml.includes('w:w="16838"'), "the landscape page keeps the portrait width");
});

Deno.test("document.word: a table of contents is a real field Word can fill", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.word",
    { title: "تقرير", content: "# الأول\nنص.\n# الثاني\nنص.", toc: true },
    ctx,
  );
  assert(result.ok, result.text);
  const xml = latin1(capture.uploads.at(-1)!.bytes);
  assert(xml.includes("fldSimple"), "no field was written for the contents");
  assert(xml.includes("TOC"), "the field is not a table-of-contents field");
  assert(xml.includes("updateFields"), "Word is not told to fill the field on open");
});
