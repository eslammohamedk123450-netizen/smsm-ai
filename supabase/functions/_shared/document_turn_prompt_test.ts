import { storedFileEnvelopeForTurn, turnRefersToStoredFile } from "./document_store.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const DOC = { id: "doc-1", name: "فاتورة-النور.pdf" };

Deno.test("a turn about a file is recognised, and a turn about the world is not", () => {
  assert(turnRefersToStoredFile("خد الملف ده ولخصه: المبلغ الإجمالي وآخر ميعاد للسداد", DOC), "a file turn was missed");
  assert(turnRefersToStoredFile("الفاتورة دي فيها إيه؟", DOC), "the invoice noun was missed");
  assert(turnRefersToStoredFile("اقرا solina-doc:doc-1 وقولي المبلغ", DOC), "a document id was missed");
  assert(!turnRefersToStoredFile("الدولار بكام النهاردة", DOC), "a price question was read as a file turn");
  assert(!turnRefersToStoredFile("إزيك", DOC), "a greeting was read as a file turn");
  assert(!turnRefersToStoredFile("", DOC), "an empty turn was read as a file turn");
});

function client(rows: Array<Record<string, unknown>>, parts: Array<{ position: number; label: string; body: string }>) {
  const table = (name: string) => {
    const result = () => ({ data: name === "reference_document_parts" ? parts : rows, error: null });
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      is: () => builder,
      order: () => builder,
      limit: () => Promise.resolve(result()),
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (resolve: any) => resolve(result()),
    };
    return builder;
  };
  return { from: (name: string) => table(name) };
}

Deno.test("the chat turn gets the same envelope the Telegram path builds", async () => {
  const rows = [{ id: "doc-1", name: "فاتورة-النور.pdf", conversation_id: null, created_at: "2026-12-17T10:38:45Z" }];
  const parts = [{ position: 0, label: "1", body: "فاتورة شركة النور\nالمبلغ الإجمالي: 51300 جنيه\nآخر ميعاد للسداد: 20 ديسمبر 2026" }];
  const found = await storedFileEnvelopeForTurn(client(rows, parts), {
    userId: "u1",
    conversationId: "conv-new",
    message: "خد الملف ده ولخصه: المبلغ الإجمالي وآخر ميعاد للسداد",
  });
  assert(found !== null, "a file turn with a stored document got no envelope");
  assert(found!.envelope.includes("<<solina-file"), `the envelope is not the channel's shape: ${found!.envelope}`);
  assert(found!.envelope.includes("51300"), "the amount is not in the envelope");
  assert(found!.name === "فاتورة-النور.pdf", "the name was lost");

  const notAboutAFile = await storedFileEnvelopeForTurn(client(rows, parts), {
    userId: "u1",
    conversationId: "conv-new",
    message: "الدولار بكام النهاردة",
  });
  assert(notAboutAFile === null, "a price question was given the document");
});

Deno.test("no stored document means no envelope, even on a file turn", async () => {
  const empty = await storedFileEnvelopeForTurn(client([], []), {
    userId: "u1",
    conversationId: "conv-new",
    message: "خد الملف ده ولخصه",
  });
  assert(empty === null, "an account with no document produced an envelope");
});

Deno.test("a long document is cut and says so, rather than arriving silently short", async () => {
  const rows = [{ id: "doc-2", name: "تقرير.pdf", conversation_id: "conv-new" }];
  const parts = [{ position: 0, label: "1", body: "ا".repeat(30000) }];
  const found = await storedFileEnvelopeForTurn(client(rows, parts), {
    userId: "u1",
    conversationId: "conv-new",
    message: "لخص الملف",
  });
  assert(found !== null, "no envelope for a long document");
  assert(found!.envelope.includes('shown="12000" of="30000"'), `the cut is not stated: ${found!.envelope.slice(0, 120)}`);
});
