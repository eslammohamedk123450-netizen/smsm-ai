import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deliverSummaryOnce, turnKeyOf, turnRequestId } from "./summary_delivery.ts";

// One summary, one turn, one message. These pin the order the live failure was missing: the claim is
// taken before anything is pushed, a claimed turn is not written or sent again, and a push that did
// not go out hands the claim back instead of leaving the turn looking answered.

function fakeClient(options: { claim?: boolean | "error"; failPush?: boolean } = {}) {
  const order: string[] = [];
  const claims = new Map<string, string>();
  const rows: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  let pushFailed = options.failPush === true;
  const rpc = (name: string, args: Record<string, unknown>) => {
    if (name !== "suly_claim_telegram_delivery") return Promise.resolve({ data: null, error: { message: "unexpected" } });
    order.push("claim");
    if (options.claim === "error") return Promise.resolve({ data: null, error: { message: "claim_unavailable" } });
    const key = String(args.p_delivery_key);
    if (claims.has(key)) return Promise.resolve({ data: false, error: null });
    // The claim row records which job took it, which is what tells a retry from a second job.
    claims.set(key, String(args.p_job_id ?? ""));
    return Promise.resolve({ data: true, error: null });
  };
  const from = (table: string) => {
    if (table === "telegram_deliveries") {
      const holder = () => ({
        eq: (_column: string, value: string) => ({
          limit: () =>
            Promise.resolve({
              data: claims.has(value) ? [{ job_id: claims.get(value) }] : [],
              error: null,
            }),
        }),
      });
      return {
        select: holder,
        delete: () => ({
          eq: (_column: string, value: string) => {
            deleted.push(value);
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
            if (!exists) rows.push({ ...row, id: `msg-${rows.length + 1}` });
            return Promise.resolve({ data: exists ? null : { id: `msg-${rows.length}` }, error: null });
          },
        }),
      }),
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }) }),
        }),
      }),
    };
  };
  const send = ({ text }: { userId: string; text: string }) => {
    order.push("send");
    if (pushFailed) {
      pushFailed = false;
      return Promise.resolve({ delivered: false, reason: "telegram_failed" });
    }
    void text;
    return Promise.resolve({ delivered: true });
  };
  return { client: { rpc, from }, order, rows, deleted, send };
}

const input = (overrides: Partial<{ userMessageId: string | null; text: string }> = {}) => ({
  userId: "user-1",
  conversationId: "conv-1",
  jobId: "job-1",
  userMessageId: overrides.userMessageId === undefined ? "msg-1" : overrides.userMessageId,
  text: overrides.text ?? "الملخص",
});

Deno.test("the delivery claim is taken before anything is pushed", async () => {
  const fake = fakeClient();
  const result = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  assertEquals(result.delivered, true);
  assertEquals(fake.order, ["claim", "send"]);
  assertEquals(fake.rows.length, 1);
});

Deno.test("a turn that already has its answer is not written or sent again", async () => {
  const fake = fakeClient();
  const first = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  const second = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  assertEquals(first.delivered, true);
  assertEquals(second.reason, "already_delivered");
  assertEquals(fake.rows.length, 1, "one answer row for one turn");
  assertEquals(fake.order.filter((step) => step === "send").length, 1, "one push for one turn");
});

Deno.test("a push that did not go out hands the claim back, so the retry can send", async () => {
  const fake = fakeClient({ failPush: true });
  const failed = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  assertEquals(failed.delivered, false);
  assertEquals(fake.deleted.length, 1, "the claim is released");
  const retried = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  assertEquals(retried.delivered, true);
  assertEquals(fake.order.filter((step) => step === "send").length, 2);
});

Deno.test("a claim that cannot be taken never becomes a push", async () => {
  const fake = fakeClient({ claim: "error" });
  const result = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input());
  assertEquals(result.delivered, false);
  assertEquals(fake.order, ["claim"]);
});

Deno.test("the turn owns the message: one turn is one key, two turns are two", async () => {
  const first = await turnKeyOf({ conversationId: "conv-1", userMessageId: "msg-1", jobId: "job-a" });
  const sameTurn = await turnKeyOf({ conversationId: "conv-1", userMessageId: "msg-1", jobId: "job-b" });
  const otherTurn = await turnKeyOf({ conversationId: "conv-1", userMessageId: "msg-2", jobId: "job-c" });
  assertEquals(first, sameTurn, "a reclaimed job on the same turn cannot write a second message");
  assertEquals(await turnRequestId({ conversationId: "conv-1", userMessageId: "msg-1", jobId: "job-a" }),
    await turnRequestId({ conversationId: "conv-1", userMessageId: "msg-1", jobId: "job-b" }));
  assert(otherTurn !== first, "a second ask is a second turn and gets its own reply");
  // A job opened without a turn can only be keyed by itself, and still cannot repeat itself.
  const jobOnly = await turnKeyOf({ conversationId: "conv-1", userMessageId: null, jobId: "job-z" });
  assertEquals(jobOnly, "job:job-z");
});

Deno.test("two asks about the same book are two replies", async () => {
  const fake = fakeClient();
  const first = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input({ userMessageId: "msg-1" }));
  const second = await deliverSummaryOnce({ client: fake.client, botToken: null, send: fake.send }, input({ userMessageId: "msg-2" }));
  assertEquals(first.delivered, true);
  assertEquals(second.delivered, true);
  assertEquals(fake.rows.length, 2);
  assertEquals(fake.order.filter((step) => step === "send").length, 2);
});
