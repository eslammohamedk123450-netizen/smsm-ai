// What the mailbox tools actually return, tested against Gmail's own message resource.
//
// The fixtures below are the shape Gmail's API returns for format=full: headers in
// payload.headers, base64url bodies in payload.parts[*].body.data, and an attachment as a part
// with a filename and body.attachmentId. Composio's toolkit docs say lightweight formats may omit
// attachmentList entirely, and its download tool takes the attachmentId from that part. The
// flattened fields (attachmentList, messageText, sender, subject) are accepted too, because the
// metadata formats return those instead.
//
// The executor is a recorder: no test reaches a real mailbox.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runGmailSkill } from "./run.ts";
import type { GmailContext } from "./types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
type Call = { userId: string; slug: string; args: Record<string, unknown> };

function recorder(data: unknown) {
  const calls: Call[] = [];
  const ctx: GmailContext = {
    userId: QA_UID,
    execute: (userId, slug, args) => {
      calls.push({ userId, slug, args });
      return Promise.resolve({ ok: true, data });
    },
  };
  return { ctx, calls };
}

/** Gmail hands bodies back base64url encoded. */
const b64 = (text: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const FULL_MESSAGE = {
  messageId: "19b11732c1b578fd",
  threadId: "19bf77729bcb3a44",
  labelIds: ["INBOX", "UNREAD"],
  internalDate: "1796714400000",
  payload: {
    partId: "",
    mimeType: "multipart/mixed",
    filename: "",
    headers: [
      { name: "Subject", value: "Quote for December" },
      { name: "From", value: "Boss <boss@example.org>" },
      { name: "To", value: "me@example.org" },
      { name: "Date", value: "Tue, 8 Dec 2026 10:00:00 +0200" },
    ],
    body: { size: 0 },
    parts: [
      {
        partId: "0",
        mimeType: "multipart/alternative",
        filename: "",
        body: { size: 0 },
        parts: [
          { partId: "0.0", mimeType: "text/plain", filename: "", body: { size: 24, data: b64("Please see the quote.\r\n") } },
          { partId: "0.1", mimeType: "text/html", filename: "", body: { size: 34, data: b64("<p>Please see the quote.</p>") } },
        ],
      },
      { partId: "1", mimeType: "application/pdf", filename: "quote.pdf", body: { attachmentId: "ANGjdJ8sZZZ", size: 20480 } },
    ],
  },
};

const HTML_ONLY = {
  payload: {
    mimeType: "text/html",
    headers: [{ name: "Subject", value: "Newsletter" }],
    body: { size: 40, data: b64("<div>Hello <b>there</b></div><div>Second line</div>") },
  },
};

Deno.test("gmail.list_attachments: asks for the hydrated message and walks the MIME tree for the real ids", async () => {
  const r = recorder(FULL_MESSAGE);
  const out = await runGmailSkill("gmail.list_attachments", { message_id: "19b11732c1b578fd" }, r.ctx);
  assertEquals(r.calls[0].args.format, "full", "a metadata read can omit the attachment list entirely");
  assertEquals(out.ok, true);
  assert(out.text.includes("quote.pdf"), out.text);
  assert(out.text.includes("ANGjdJ8sZZZ"), out.text);
  assert(out.text.includes("application/pdf"), out.text);
  assert(out.text.includes("20480"), out.text);
  assert(!out.text.includes("Please see the quote"), "listing attachments must not paste the message body");
  assertEquals((out.data as unknown[]).length, 1);
});

Deno.test("gmail.list_attachments: says there are none only when the message itself came back readable", async () => {
  const plain = recorder({ payload: { mimeType: "text/plain", body: { data: b64("no files here") } } });
  const none = await runGmailSkill("gmail.list_attachments", { message_id: "m1" }, plain.ctx);
  assertEquals(none.ok, true);
  assert(none.text.toLowerCase().includes("no attachments"), none.text);

  const nothing = recorder({});
  const blind = await runGmailSkill("gmail.list_attachments", { message_id: "m1" }, nothing.ctx);
  assertEquals(blind.ok, false, "an unreadable message is not an empty one");
  assert(!blind.text.toLowerCase().includes("no attachments"), blind.text);
});

Deno.test("gmail.list_attachments: still reads the flattened attachment list the metadata formats return", async () => {
  const r = recorder({ attachmentList: [{ filename: "cv.pdf", attachmentId: "a1", mimeType: "application/pdf", size: 1200 }] });
  const out = await runGmailSkill("gmail.list_attachments", { message_id: "m1" }, r.ctx);
  assertEquals(out.ok, true);
  assert(out.text.includes("cv.pdf") && out.text.includes("a1"));
});

Deno.test("gmail.forward_as_draft: builds the forward from the message's own headers and body", async () => {
  const r = recorder(FULL_MESSAGE);
  const out = await runGmailSkill("gmail.forward_as_draft", { message_id: "19b11732c1b578fd", to: ["sara@example.org"], note: "FYI" }, r.ctx);
  assertEquals(out.ok, true, out.text);
  assertEquals(r.calls.length, 2);
  const draft = r.calls[1].args;
  assertEquals(draft.subject, "Fwd: Quote for December");
  const body = String(draft.body);
  assert(body.startsWith("FYI"), body);
  assert(body.includes("Please see the quote."), body);
  assert(body.includes("Boss <boss@example.org>"), body);
  assert(body.includes("Tue, 8 Dec 2026 10:00:00 +0200"), body);
  assertEquals(draft.recipient_email, "sara@example.org");
});

Deno.test("gmail.forward_as_draft: reads an HTML-only message as text, not as markup", async () => {
  const r = recorder(HTML_ONLY);
  const out = await runGmailSkill("gmail.forward_as_draft", { message_id: "m1", to: ["sara@example.org"] }, r.ctx);
  assertEquals(out.ok, true, out.text);
  const body = String(r.calls[1].args.body);
  assert(body.includes("Hello there"), body);
  assert(body.includes("Second line"), body);
  assert(!body.includes("<b>"), body);
  assertEquals(r.calls[1].args.subject, "Fwd: Newsletter");
});

Deno.test("gmail.forward_as_draft: drafts nothing when the message carries no readable text", async () => {
  const r = recorder({ payload: { mimeType: "text/plain", body: {} } });
  const out = await runGmailSkill("gmail.forward_as_draft", { message_id: "m1", to: ["sara@example.org"] }, r.ctx);
  assertEquals(out.ok, false);
  assertEquals(r.calls.length, 1, "no draft is created from an empty original");
});

Deno.test("gmail.list_labels: reads the id and the name however the list comes back", async () => {
  const api = recorder({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_1", name: "Work", type: "user" }] });
  const out = await runGmailSkill("gmail.list_labels", {}, api.ctx);
  assertEquals(out.ok, true);
  assert(out.text.includes("Work") && out.text.includes("Label_1"), out.text);
  assert(out.text.includes("INBOX"), out.text);

  const snake = recorder({ labels: [{ labelId: "Label_7", labelName: "Invoices" }] });
  const alt = await runGmailSkill("gmail.list_labels", {}, snake.ctx);
  assertEquals(alt.ok, true);
  assert(alt.text.includes("Invoices") && alt.text.includes("Label_7"), alt.text);
  assert(!alt.text.includes("undefined"), alt.text);

  const asText = recorder(JSON.stringify({ labels: [{ id: "Label_2", name: "Family" }] }));
  const text = await runGmailSkill("gmail.list_labels", {}, asText.ctx);
  assertEquals(text.ok, true);
  assert(text.text.includes("Family"), text.text);

  const odd = recorder({ somethingElse: true });
  const refused = await runGmailSkill("gmail.list_labels", {}, odd.ctx);
  assertEquals(refused.ok, false, "an unreadable answer is not 'you have no labels'");
});

Deno.test("gmail.create_draft: hands back the draft id the send skill needs", async () => {
  const flat = recorder({ draft_id: "r-99885592323229922" });
  const out = await runGmailSkill("gmail.create_draft", { to: ["sara@example.org"], subject: "Hi", body: "Hello" }, flat.ctx);
  assertEquals(out.ok, true);
  assert(out.text.includes("r-99885592323229922"), out.text);

  const nested = recorder({ id: "r555", message: { id: "m555" } });
  const alt = await runGmailSkill("gmail.create_draft", { to: ["sara@example.org"], subject: "Hi", body: "Hello" }, nested.ctx);
  assert(alt.text.includes("r555"), alt.text);
});

Deno.test("the catalog can tell that every Gmail skill needs a connected mailbox", async () => {
  // The catalog only evaluates a skill's needs when its status is ported_needs_key, and it reads a
  // connection need from the words "connected ... account". Without both, a Gmail row is listed as
  // available while the skill itself would refuse for want of a mailbox.
  const { GMAIL_SKILL_SPECS } = await import("./family.ts");
  assertEquals(GMAIL_SKILL_SPECS.length >= 20, true);
  for (const spec of GMAIL_SKILL_SPECS) {
    assertEquals(spec.status, "ported_needs_key", spec.id);
    assert((spec.needs ?? []).some((need) => /connected .*account/i.test(need)), `${spec.id} names no connected account`);
  }
});
