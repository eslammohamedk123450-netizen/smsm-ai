// The vendor's Gmail message shape, shaped the way the planner receives it.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { shapeComposioReadResult } from "./composio.ts";

const VENDOR = {
  successful: true,
  data: {
    messages: [{
      messageId: "1a27096a443cfb5a",
      messageTimestamp: "2026-12-13T18:07:29Z",
      messageText: "",
      sender: "eslammohamedk123450-netizen <notifications@github.com>",
      subject: "[smsm-ai] Run failed: Verify Edge Function deployment artifacts",
      preview: { body: "Some jobs were not successful", subject: "[smsm-ai] Run failed" },
      threadId: "1a27096a443cfb5a",
    }],
  },
};

Deno.test("a Gmail read keeps the sender, the subject, the body and the date", () => {
  const shaped = shapeComposioReadResult("gmail", "هاتلي آخر إيميل وصلني ومين اللي بعته", VENDOR) as {
    records: Array<Record<string, string>>;
  };
  assertEquals(shaped.records.length, 1);
  const record = shaped.records[0];
  assertEquals(record.sender, "eslammohamedk123450-netizen <notifications@github.com>");
  assertEquals(record.title, "[smsm-ai] Run failed: Verify Edge Function deployment artifacts");
  assertEquals(record.content, "Some jobs were not successful");
  assertEquals(record.date, "2026-12-13T18:07:29Z");
});

Deno.test("a Gmail read with no messages still reports zero rather than inventing one", () => {
  const shaped = shapeComposioReadResult("gmail", "هاتلي آخر إيميل", { successful: true, data: { messages: [] } }) as {
    records: unknown[];
    returned_record_count: number;
  };
  assertEquals(shaped.records.length, 0);
  assertEquals(shaped.returned_record_count, 0);
});

Deno.test("one vendor message is one record, not two: preview belongs to its parent", () => {
  const shaped = shapeComposioReadResult("gmail", "لخصلي آخر ٣ إيميلات", {
    successful: true,
    data: {
      messages: [
        { sender: "a <a@b.c>", subject: "s1", messageTimestamp: "2026-12-13T10:00:00Z", preview: { body: "b1" } },
        { sender: "d <d@e.f>", subject: "s2", messageTimestamp: "2026-12-12T10:00:00Z", preview: { body: "b2" } },
        { sender: "g <g@h.i>", subject: "s3", messageTimestamp: "2026-12-11T10:00:00Z", preview: { body: "b3" } },
      ],
    },
  }) as { records: Array<Record<string, string>> };
  assertEquals(shaped.records.length, 3);
  assertEquals(shaped.records.map((r) => r.title), ["s1", "s2", "s3"]);
  assertEquals(shaped.records[0].content, "b1");
});
