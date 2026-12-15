// The connector read's own fields: the search phrase and the count.
//
// Both were decided by reading the person's sentence before this: requestedGmailResultLimit parsed
// «آخر ٣ إيميلات» for a number, and hasFailureFilter looked for «فشل» to decide which records to keep.
// The tool declares the two fields now, so the model that already reads the sentence can say what it
// means. These tests pin the three things that make that a door and not a rewrite: the model's words
// are the task when it wrote them, the sentence is still read when it did not, and the count it asked
// for is the count that comes back.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { connectorReadTask, connectorSearchQuery, shapeComposioReadResult } from "./composio.ts";

const THREE = {
  successful: true,
  data: {
    messages: [
      { sender: "a <a@b.c>", subject: "s1", messageTimestamp: "2026-12-13T10:00:00Z", preview: { body: "b1" } },
      { sender: "d <d@e.f>", subject: "s2", messageTimestamp: "2026-12-12T10:00:00Z", preview: { body: "b2" } },
      { sender: "g <g@h.i>", subject: "s3", messageTimestamp: "2026-12-11T10:00:00Z", preview: { body: "b3" } },
    ],
  },
};

Deno.test("the model's own query is the task, and its count travels with it", () => {
  const task = connectorReadTask("gmail", "هاتلي آخر إيميل", { query: "invoice from Acme", limit: 3 });
  assertEquals(task.includes("invoice from Acme"), true);
  assertEquals(task.includes("no more than 3"), true);
  // Whitespace the model wrapped around it does not reach the vendor.
  assertEquals(connectorReadTask("gmail", "x", { query: "  invoice   from Acme  " }).includes("invoice from Acme"), true);
});

Deno.test("no query means the reading the router always made, byte for byte", () => {
  const sentence = "هاتلي آخر إيميل وصلني ومين اللي بعته";
  assertEquals(connectorReadTask("gmail", sentence), connectorSearchQuery("gmail", sentence));
  assertEquals(connectorReadTask("gmail", sentence, { limit: 3 }), connectorSearchQuery("gmail", sentence));
  assertEquals(connectorReadTask("gmail", sentence, { query: "   " }), connectorSearchQuery("gmail", sentence));
});

Deno.test("the count the model asked for is the count that comes back, and it is clamped", () => {
  const two = shapeComposioReadResult("gmail", "هاتلي إيميلاتي", THREE, { limit: 2 }) as {
    records: unknown[];
    requested_limit: number;
  };
  assertEquals(two.requested_limit, 2);
  assertEquals(two.records.length, 2);
  const huge = shapeComposioReadResult("gmail", "هاتلي إيميلاتي", THREE, { limit: 999 }) as { requested_limit: number };
  assertEquals(huge.requested_limit, 50);
  // Zero and a non-number are not a count: the sentence decides, exactly as it did before.
  const zero = shapeComposioReadResult("gmail", "لخصلي آخر ٣ إيميلات", THREE, { limit: 0 }) as { requested_limit: number };
  assertEquals(zero.requested_limit, 3);
});

Deno.test("a filter the model named is a filter it chose", () => {
  const vendor = {
    successful: true,
    data: {
      messages: [
        { sender: "a <a@b.c>", subject: "all good", preview: { body: "deployed" } },
        { sender: "d <d@e.f>", subject: "run failed", preview: { body: "the job failed" } },
      ],
    },
  };
  const named = shapeComposioReadResult("gmail", "هاتلي آخر إيميل", vendor, { query: "failed runs" }) as {
    records: Array<Record<string, string>>;
    content_filter?: string;
  };
  assertEquals(named.records.length, 1);
  assertEquals(named.records[0].title, "run failed");
  assertEquals(named.content_filter, "failed/failure");
  // The sentence says nothing about failures and neither did the model: nothing is filtered.
  const plain = shapeComposioReadResult("gmail", "شوف الإيميلات", vendor) as { records: unknown[] };
  assertEquals(plain.records.length, 2);
});
