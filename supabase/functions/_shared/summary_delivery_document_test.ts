import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deliverSummaryOnce } from "./summary_delivery.ts";

// One document, one delivery. On 15 Dec the same 2,536 characters reached him three times - 20:58:38,
// 21:19:04, 21:57:06 - from one stored summary, because the claim was keyed on the turn and every new
// turn was a fresh claim. These pin the document's mark, which is the record that was missing.

function fakeClient(options: { deliveredAt?: string | null; failPush?: boolean } = {}) {
  const claims = new Map<string, string>();
  const pushes: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const documents = new Map<string, { delivered_at: string | null }>();
  if (options.deliveredAt !== undefined) documents.set("doc-1", { delivered_at: options.deliveredAt });

  const rpc = (name: string, args: Record<string, unknown>) => {
    if (name !== "suly_claim_telegram_delivery") return Promise.resolve({ data: null, error: { message: "unexpected" } });
    const key = String(args.p_delivery_key);
    if (claims.has(key)) return Promise.resolve({ data: false, error: null });
    claims.set(key, String(args.p_job_id ?? ""));
    return Promise.resolve({ data: true, error: null });
  };

  const from = (table: string) => {
    if (table === "document_summaries") {
      const read = () => ({
        eq: (_column: string, value: string) => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: documents.get(value) ?? null, error: null }),
          }),
        }),
      });
      const write = (patch: Record<string, unknown>) => ({
        eq: (_column: string, value: string) => ({
          eq: () => {
            const current = documents.get(value) ?? { delivered_at: null };
            documents.set(value, { ...current, ...(patch as { delivered_at?: string | null }) });
            return Promise.resolve({ error: null });
          },
        }),
      });
      return { select: read, update: write };
    }
    if (table === "telegram_deliveries") {
      return {
        select: () => ({
          eq: (_column: string, value: string) => ({
            limit: () => Promise.resolve({ data: claims.has(value) ? [{ job_id: claims.get(value) }] : [], error: null }),
          }),
        }),
        delete: () => ({
          eq: (_column: string, value: string) => {
            claims.delete(value);
            return Promise.resolve({ error: null });
          },
        }),
      };
    }
    return {
      upsert: (row: Record<string, unknown>) => ({
        select: () => ({
          maybeSingle: () => {
            const exists = rows.some((existing) => existing.request_id === row.request_id);
            if (!exists) rows.push({ ...row, id: `m${rows.length + 1}` });
            return Promise.resolve({ data: exists ? null : { id: `m${rows.length}` }, error: null });
          },
        }),
      }),
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
    };
  };

  return {
    client: { rpc, from } as never,
    pushes,
    rows,
    documents,
  };
}

const deps = (client: unknown, pushes: string[]) => ({
  client,
  botToken: null,
  send: async ({ text }: { userId: string; text: string }) => {
    pushes.push(text);
    return { delivered: true };
  },
});

const base = {
  userId: "u1",
  conversationId: "c1",
  jobId: "job-1",
  userMessageId: "turn-1",
  text: "الملخص الكامل للكتاب",
  documentId: "doc-1",
};

Deno.test("the first delivery for a document goes out and marks the document", async () => {
  const harness = fakeClient();
  const result = await deliverSummaryOnce(deps(harness.client, harness.pushes), base);
  assertEquals(result.delivered, true);
  assertEquals(harness.pushes.length, 1);
  assert(harness.documents.get("doc-1")?.delivered_at, "the document was not marked delivered");
});

Deno.test("a second turn on the same document sends nothing, whatever its turn id", async () => {
  const harness = fakeClient({ deliveredAt: "2026-12-15T20:58:38.000Z" });
  const result = await deliverSummaryOnce(deps(harness.client, harness.pushes), { ...base, jobId: "job-2", userMessageId: "turn-2" });
  assertEquals(result.delivered, false);
  assertEquals(result.reason, "already_delivered");
  assertEquals(harness.pushes.length, 0, "the summary was pushed a second time");
  assertEquals(harness.rows.length, 0, "a second answer row was written");
});

Deno.test("without a document the claim is still the turn's, and two turns are two replies", async () => {
  const harness = fakeClient();
  const first = await deliverSummaryOnce(deps(harness.client, harness.pushes), { ...base, documentId: null });
  const second = await deliverSummaryOnce(deps(harness.client, harness.pushes), { ...base, documentId: null, jobId: "job-2", userMessageId: "turn-2" });
  assertEquals(first.delivered, true);
  assertEquals(second.delivered, true);
  assertEquals(harness.pushes.length, 2);
});

Deno.test("a push that fails leaves the document unmarked, so the next turn may send it", async () => {
  const harness = fakeClient();
  const failing = {
    client: harness.client,
    botToken: null,
    send: async () => ({ delivered: false, reason: "push_failed" }),
  };
  const result = await deliverSummaryOnce(failing as never, base);
  assertEquals(result.delivered, false);
  assertEquals(harness.documents.get("doc-1")?.delivered_at ?? null, null, "a failed push left the document marked delivered");
});

Deno.test("the mark is written before the push, never after it", async () => {
  const harness = fakeClient();
  let markedAtSend: string | null | undefined;
  const deps2 = {
    client: harness.client,
    botToken: null,
    send: async ({ text }: { userId: string; text: string }) => {
      markedAtSend = harness.documents.get("doc-1")?.delivered_at ?? null;
      harness.pushes.push(text);
      return { delivered: true };
    },
  };
  const result = await deliverSummaryOnce(deps2 as never, base);
  assertEquals(result.delivered, true);
  assert(markedAtSend, "the document was not marked before the push, so a crash there would send it twice");
});
