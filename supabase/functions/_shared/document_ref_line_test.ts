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

// The rule the review asked for, tested at the row the prompt gets. Three stored files, one of them
// carrying a figure: the line lists at most two and never a character of the text. Before 17 Dec the
// input had no content field at all, so the "carries no content" assertion could not fail - a green
// about something that was not there.
Deno.test("three files with text: two at most, and not one character of the content", () => {
  const three = [
    { name: "فاتورة-النور.pdf", createdAt: "2026-12-17T09:00:00Z", text: "المبلغ الإجمالي 51300 جنيه، وآخر ميعاد للسداد 20 ديسمبر." },
    { name: "عقد.pdf", createdAt: "2026-12-16T09:00:00Z", text: "البند الخامس: 51300 جنيه." },
    { name: "تقرير.pdf", createdAt: "2026-12-15T09:00:00Z", text: "ملخص التقرير." },
  ];
  const line = documentRefSentences(three, { limit: 2 }) ?? "";
  assertStringIncludes(line, "فاتورة-النور.pdf");
  assertStringIncludes(line, "عقد.pdf");
  assertEquals(line.includes("تقرير.pdf"), false, `a third file was listed: ${line}`);
  assertEquals(/51300|الإجمالي|السداد|البند/u.test(line), false, `the line carries content: ${line}`);
});

// The route may not build this line itself: if it does, it has to write the sentence, and this test
// reads the route's source for it. Planting a route-built line is what turns this red.
Deno.test("the route builds the reference line only through this function", async () => {
  const route = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertStringIncludes(route, "documentRefSentences(");
  assertEquals(route.includes("عندك ملف"), false, "the route builds its own reference line");
});

Deno.test("a turn that asks about a stored file gets its text in the same turn", async () => {
  const { storedFileTextForTurn } = await import("./document_store.ts");
  const rows = [{ id: "doc-1", name: "فاتورة-النور.pdf", created_at: "2026-12-17T09:31:15Z" }];
  const parts = [{ position: 0, label: "1", body: "المبلغ الإجمالي: 51300 جنيه\nآخر ميعاد للسداد: 20 ديسمبر 2026" }];
  const client = {
    from: (table: string) => {
      const result = () => ({ data: table === "reference_document_parts" ? parts : rows, error: null });
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve({ data: rows[0], error: null }),
        then: (resolve: any) => resolve(result()),
      };
      return builder;
    },
  };
  const documents = await (await import("./document_store.ts")).recentStoredDocuments(client, { userId: "u1" });
  const found = await storedFileTextForTurn(client, { userId: "u1", message: "خد الملف ده ولخصه: المبلغ الإجمالي وآخر ميعاد للسداد", documents });
  assertStringIncludes(found?.envelope ?? "", "51300");
  assertStringIncludes(found?.envelope ?? "", "<<solina-file");

  const notAboutAFile = await storedFileTextForTurn(client, { userId: "u1", message: "الدولار بكام النهاردة", documents });
  assertEquals(notAboutAFile, null, "a price question was given the stored file's text");
});

Deno.test("the gate's source is the same text the prompt carries", async () => {
  // The v524 failure: the document reached the model and the gate saw no source, so a correct summary
  // was replaced by the price sentence. The text the turn loads is the gate's source, by construction.
  const { storedFileTextForTurn } = await import("./document_store.ts");
  const rows = [{ id: "doc-1", name: "فاتورة-النور.pdf", created_at: "2026-12-17T09:31:15Z" }];
  const parts = [{ position: 0, label: "1", body: "المبلغ الإجمالي: 51300 جنيه" }];
  const client = {
    from: (table: string) => {
      const result = () => ({ data: table === "reference_document_parts" ? parts : rows, error: null });
      const builder: any = {
        select: () => builder, eq: () => builder, order: () => builder,
        limit: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve({ data: rows[0], error: null }),
        then: (resolve: any) => resolve(result()),
      };
      return builder;
    },
  };
  const documents = await (await import("./document_store.ts")).recentStoredDocuments(client, { userId: "u1" });
  const found = await storedFileTextForTurn(client, { userId: "u1", message: "لخص الملف", documents });
  assertStringIncludes(found?.text ?? "", "51300");
});
