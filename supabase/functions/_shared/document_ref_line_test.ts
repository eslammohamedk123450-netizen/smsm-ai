import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { documentRefSentences, recentStoredDocuments } from "./document_store.ts";

const DOC = { name: "فاتورة-النور.pdf", createdAt: "2026-12-17T09:31:15.320246+00:00" };

Deno.test("the reference names the file and its date, and carries no content", () => {
  const line = documentRefSentences([DOC]);
  assertStringIncludes(line ?? "", "فاتورة-النور.pdf");
  assertStringIncludes(line ?? "", "ديسمبر");
  // The owner's condition: the name and the date, never any part of the file.
  assertEquals(/51300|الإجمالي|السداد/u.test(line ?? ""), false, `the line carries content: ${line}`);
});

Deno.test("one file by default, two at most, newest first", () => {
  const three = [
    { name: "الأحدث.pdf", createdAt: "2026-12-17T09:00:00Z" },
    { name: "التاني.pdf", createdAt: "2026-12-16T09:00:00Z" },
    { name: "التالت.pdf", createdAt: "2026-12-15T09:00:00Z" },
  ];
  const one = documentRefSentences(three) ?? "";
  assertStringIncludes(one, "الأحدث.pdf");
  assertEquals(one.includes("التاني.pdf"), false, "a second file was listed by default");
  const two = documentRefSentences(three, { limit: 2 }) ?? "";
  assertStringIncludes(two, "التاني.pdf");
  assertEquals(two.includes("التالت.pdf"), false, "a third file was listed");
});

Deno.test("no stored document means no line at all", () => {
  assertEquals(documentRefSentences([]), null);
});

Deno.test("the account's documents come back newest first, name and date only", async () => {
  const rows = [
    { id: "d1", name: "أ.pdf", created_at: "2026-12-17T09:00:00Z" },
    { id: "d2", name: "ب.pdf", created_at: "2026-12-16T09:00:00Z" },
  ];
  const client = {
    from: () => {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => Promise.resolve({ data: rows, error: null }),
      };
      return builder;
    },
  };
  const found = await recentStoredDocuments(client, { userId: "u1" });
  assertEquals(found.map((row) => row.name), ["أ.pdf", "ب.pdf"]);
  assertEquals(Object.keys(found[0]).sort(), ["createdAt", "id", "name"]);
});
