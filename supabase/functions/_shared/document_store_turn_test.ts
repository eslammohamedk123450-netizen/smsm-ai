import { newestDocumentForTurn } from "./document_store.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function client(rows: Array<{ id: string; name: string; conversation_id: string | null; created_at: string }>) {
  const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  return {
    calls,
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      calls.push({ table, filters });
      const builder: any = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder; },
        order: () => builder,
        limit: () => Promise.resolve({ data: rows, error: null }),
      };
      return builder;
    },
  };
}

Deno.test("a document stored without a conversation is still the turn's evidence", async () => {
  const fake = client([
    { id: "doc-new", name: "فاتورة-النور.pdf", conversation_id: null, created_at: "2026-12-17T10:38:45Z" },
    { id: "doc-old", name: "خطة.pdf", conversation_id: "conv-a", created_at: "2026-12-16T09:00:00Z" },
  ]);
  const found = await newestDocumentForTurn(fake, { userId: "u1", conversationId: "conv-a" });
  assert(found?.id === "doc-old", `the turn's own conversation was not preferred: ${JSON.stringify(found)}`);
  const withoutConversation = await newestDocumentForTurn(fake, { userId: "u1", conversationId: "conv-b" });
  assert(withoutConversation?.id === "doc-new", `the newest document for the account was not used: ${JSON.stringify(withoutConversation)}`);
  const noConversationAtAll = await newestDocumentForTurn(fake, { userId: "u1", conversationId: null });
  assert(noConversationAtAll?.id === "doc-new", "with no conversation the newest document was not used");
  // The account filter is still there: a document is only evidence for its owner.
  assert(fake.calls[0].filters.some(([column, value]) => column === "user_id" && value === "u1"), "the lookup is not scoped to the account");
});

Deno.test("no documents means no evidence, and no account means no lookup", async () => {
  const empty = client([]);
  assert((await newestDocumentForTurn(empty, { userId: "u1", conversationId: "conv-a" })) === null, "an empty account produced a document");
  const unused = client([]);
  assert((await newestDocumentForTurn(unused, { userId: "", conversationId: "conv-a" })) === null, "a missing account produced a document");
  assert(unused.calls.length === 0, "a missing account still queried the table");
});
