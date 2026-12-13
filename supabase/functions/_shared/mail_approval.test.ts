import { assertEquals, assert } from "jsr:@std/assert@1";
import { buildMailCards, mailApprovalKeyboard, mailDeniedText, mailSendFailedText, parseMailCallback } from "./mail_approval.ts";

const ID = "8f14e45f-ceea-4e8b-9d7a-0b3f0f2b1a11";
const base = {
  approvalId: ID,
  kind: "new" as const,
  to: [{ address: "ahmed@example.com", name: "أحمد" }],
  subject: "اجتماع الخميس",
  body: "أهلاً، الاجتماع اتأجل للخميس.",
};

Deno.test("a short message is one card, and that card asks", () => {
  const cards = buildMailCards(base);
  assertEquals(cards.length, 1);
  assertEquals(cards[0].asksApproval, true);
  assert(cards[0].text.includes("النوع: رسالة جديدة"));
  assert(cards[0].text.includes("إلى: أحمد — ahmed@example.com"));
  assert(cards[0].text.includes("الموضوع: اجتماع الخميس"));
  assert(cards[0].text.includes(base.body));
  assert(!cards[0].text.includes("حرف،"));
});

Deno.test("a reply names the thread and who last wrote in it, before anything else", () => {
  const cards = buildMailCards({ ...base, kind: "reply", thread: { subject: "اجتماع الخميس", lastFrom: "أحمد", lastAt: "12 ديسمبر 2026" } });
  const lines = cards[0].text.split("\n");
  assert(lines[2].includes("رد داخل محادثة «اجتماع الخميس»"));
  assert(lines[3].includes("أحمد"));
});

Deno.test("a long body is carried across cards, never clipped, and only the last one asks", () => {
  const body = "سطر في الرسالة الطويلة.\n".repeat(300);
  const cards = buildMailCards({ ...base, body });
  assert(cards.length > 1);
  const rejoined = cards.map((c) => c.text).join("\n");
  for (const line of body.trim().split("\n").slice(0, 300)) assert(rejoined.includes(line));
  assertEquals(cards.filter((c) => c.asksApproval).length, 1);
  assertEquals(cards[cards.length - 1].asksApproval, true);
  for (const card of cards.slice(0, -1)) assert(card.text.includes("فيه باقي في الكارت اللي بعده"));
  assert(cards[0].text.includes("حرف،"));
  for (const card of cards) assert(card.text.length < 4096, "a card has to fit one Telegram message");
});

Deno.test("the buttons carry the approval id and nothing else does", () => {
  const keyboard = mailApprovalKeyboard(ID);
  assertEquals(keyboard.inline_keyboard[0][0].callback_data, `mail:yes:${ID}`);
  assertEquals(keyboard.inline_keyboard[0][1].callback_data, `mail:no:${ID}`);
  assertEquals(parseMailCallback(`mail:yes:${ID}`), { approvalId: ID, decision: "approved" });
  assertEquals(parseMailCallback(`mail:no:${ID}`), { approvalId: ID, decision: "denied" });
  assertEquals(parseMailCallback(`dev:yes:${ID}`), null);
  assertEquals(parseMailCallback(`mail:yes:${ID}x`), null);
  assertEquals(parseMailCallback("mail:yes:"), null);
  assertEquals(parseMailCallback(undefined), null);
});

Deno.test("a failed send says it did not send, and a refusal says nothing will be sent", () => {
  const failed = mailSendFailedText("Gmail returned 403");
  assert(failed.includes("ما اتبعتتش"));
  assert(failed.includes("403"));
  assert(failed.includes("مفيش حاجة وصلت"));
  assert(mailSendFailedText("").includes("ما أكدتش الإرسال"));
  assert(mailDeniedText().includes("مش هيتبعت حاجة"));
});
