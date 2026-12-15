// The turn owns the message, and the row it produced carries its delivery id.
//
// Measured on 15 Dec on a fresh account: two jobs on one document each took a delivery claim and each
// wrote an answer 56 seconds apart, because their payloads carried no user_message_id and the key
// fell back to job:<id>. The claim's delivery id was never written onto the message either, so the
// row and the delivery could not be tied together.
import { assertEquals } from "jsr:@std/assert@1";
import { deliverSummaryOnce, turnKeyOf } from "./summary_delivery.ts";

const conversationId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const turnId = "33333333-3333-4333-8333-333333333333";

function client(options: { newestUser?: string | null; claim?: (key: string) => boolean; holder?: string | null }) {
  const claims: string[] = [];
  const writes: { requestId?: string; jobId?: string; text: string }[] = [];
  const updates: { id: string; delivery_id: string }[] = [];
  return {
    claims,
    writes,
    updates,
    from(table: string) {
      if (table === "suly_messages") {
        // One chainable double for the three shapes this path uses: a select by conversation that
        // ends in limit(), a select by request id that ends in maybeSingle(), and an upsert that
        // ends in select().maybeSingle().
        const chain: Record<string, unknown> = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.order = () => chain;
        chain.limit = () => Promise.resolve({ data: options.newestUser ? [{ id: options.newestUser }] : [], error: null });
        chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
        return {
          select: () => chain,
          upsert: (row: { job_id?: string; content: string }) => {
            writes.push({ jobId: row.job_id, text: row.content });
            return {
              select: () => ({
                maybeSingle: () => Promise.resolve({ data: { id: "44444444-4444-4444-8444-444444444444" }, error: null }),
              }),
            };
          },
          update: (patch: { delivery_id: string }) => ({
            eq: (_column: string, value: string) => {
              updates.push({ id: value, delivery_id: patch.delivery_id });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      if (table === "telegram_deliveries") {
        const chain: Record<string, unknown> = {};
        chain.eq = () => chain;
        chain.limit = () =>
          Promise.resolve({ data: options.holder ? [{ job_id: options.holder }] : [], error: null });
        return {
          select: () => chain,
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      if (name !== "suly_claim_telegram_delivery") throw new Error(name);
      const key = String(args.p_delivery_key);
      claims.push(key);
      const ok = options.claim ? options.claim(key) : true;
      return Promise.resolve({ data: ok, error: null });
    },
  };
}

Deno.test("a job with no user_message_id keys on the conversation's newest message, not on itself", async () => {
  const fake = client({ newestUser: turnId });
  const sent: string[] = [];
  const result = await deliverSummaryOnce(
    {
      client: fake as never,
      botToken: null,
      send: ({ text }) => {
        sent.push(text);
        return Promise.resolve({ delivered: true });
      },
    },
    { userId, conversationId, jobId: "8d0a59bf-f1d2-4b42-95e9-6bab139c8a3d", userMessageId: null, text: "ملخص الكتاب" },
  );
  assertEquals(result.delivered, true);
  assertEquals(fake.claims, [`turn:${conversationId}:${turnId}`], "the claim was not keyed on the turn");
  assertEquals(fake.updates.length, 1, "the row was not stamped with its delivery id");
  assertEquals(fake.updates[0].delivery_id, `turn:${conversationId}:${turnId}`);
});

Deno.test("no turn in the conversation means nothing is written and nothing is sent", async () => {
  const fake = client({ newestUser: null });
  const sent: string[] = [];
  const result = await deliverSummaryOnce(
    {
      client: fake as never,
      botToken: null,
      send: ({ text }) => {
        sent.push(text);
        return Promise.resolve({ delivered: true });
      },
    },
    { userId, conversationId, jobId: "d0092f36-ef1c-4660-9a68-030ff41e29ca", userMessageId: null, text: "ملخص" },
  );
  assertEquals(result.delivered, false);
  assertEquals(result.reason, "turn_unknown");
  assertEquals(fake.claims.length, 0);
  assertEquals(fake.writes.length, 0);
  assertEquals(sent.length, 0);
});

Deno.test("a second job on the same turn writes nothing and sends nothing", async () => {
  const fake = client({ newestUser: turnId, claim: (key) => key !== `turn:${conversationId}:${turnId}` });
  const sent: string[] = [];
  const result = await deliverSummaryOnce(
    {
      client: fake as never,
      botToken: null,
      send: ({ text }) => {
        sent.push(text);
        return Promise.resolve({ delivered: true });
      },
    },
    { userId, conversationId, jobId: "d0092f36-ef1c-4660-9a68-030ff41e29ca", userMessageId: null, text: "ملخص" },
  );
  assertEquals(result.delivered, false);
  assertEquals(result.reason, "duplicate", "a job whose turn another job answered delivered nothing");
  assertEquals(fake.writes.length, 0, "the duplicate wrote an answer");
  assertEquals(sent.length, 0, "the duplicate pushed a message");
});

Deno.test("a job whose own earlier attempt already pushed the turn says already delivered", async () => {
  const jobId = "d0092f36-ef1c-4660-9a68-030ff41e29ca";
  const fake = client({
    newestUser: turnId,
    claim: (key) => key !== `turn:${conversationId}:${turnId}`,
    holder: jobId,
  });
  const sent: string[] = [];
  const result = await deliverSummaryOnce(
    {
      client: fake as never,
      botToken: null,
      send: ({ text }) => {
        sent.push(text);
        return Promise.resolve({ delivered: true });
      },
    },
    { userId, conversationId, jobId, userMessageId: null, text: "ملخص" },
  );
  assertEquals(result.delivered, true);
  assertEquals(result.reason, "already_delivered");
  assertEquals(fake.writes.length, 0);
  assertEquals(sent.length, 0, "the second attempt pushed the same turn twice");
});

Deno.test("a job that carries its own turn keys on it, never on the newest message", async () => {
  assertEquals(await turnKeyOf({ conversationId, userMessageId: turnId, jobId: "x" }), `turn:${conversationId}:${turnId}`);
});
