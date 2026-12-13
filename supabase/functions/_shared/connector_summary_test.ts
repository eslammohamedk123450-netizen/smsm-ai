import { assert, assertEquals } from "jsr:@std/assert";
import { buildConnectorSummaryMessages, connectorSummaryRequested, groundSummaryInRecords } from "./connector_summary.ts";

const RECORDS = [
  { sender: "noon <support@noon.com>", title: "شكراً لطلبك من نون", date: "2026-11-15", content: "طلبك رقم 4812 اتشحن وهيوصلك خلال 3 أيام." },
  { sender: "Telda <no-reply@system.telda.app>", title: "تيلدا فتحتلك باب جديد", date: "2026-12-01", content: "فعّل حساب الاستثمار من التطبيق." },
  { sender: "github <notifications@github.com>", title: "PR merged", date: "2026-12-10", content: "Your pull request was merged into main." },
];

Deno.test("his summary sentence asks for content", () => {
  assert(connectorSummaryRequested("لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة"));
  assert(!connectorSummaryRequested("هاتلي آخر إيميل وصلني"));
});

Deno.test("the messages carry the records and forbid additions", () => {
  const messages = buildConnectorSummaryMessages("لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة", RECORDS);
  const system = messages[0].content;
  assert(system.includes("ممنوع أن تضيف"));
  assert(system.includes("ممنوع أن تذكر أداة"));
  const user = messages[1].content;
  assert(user.includes("support@noon.com") && user.includes("PR merged"));
  assert(!user.includes("4812") === false, "the body must travel with the record");
});

Deno.test("a summary that stays inside the records passes", () => {
  const summary = "رسالة نون بتقول إن طلبك رقم 4812 اتشحن. تيلدا بتقول فعّل حساب الاستثمار من التطبيق. وجيتهاب بيقول إن الـ PR اتعمل merge.";
  const verdict = groundSummaryInRecords(summary, RECORDS);
  assert(verdict.ok, JSON.stringify(verdict));
});

Deno.test("an invented name, number or quote is refused", () => {
  const inventedName = groundSummaryInRecords("رسالة من البنك الأهلي عن حسابك.", RECORDS);
  assert(!inventedName.ok && /^unsupported_(word|sentence)/.test(inventedName.reason!), JSON.stringify(inventedName));
  const inventedEnglish = groundSummaryInRecords("A message from Barclays about your account.", RECORDS);
  assert(!inventedEnglish.ok && inventedEnglish.reason!.startsWith("unsupported_word"), JSON.stringify(inventedEnglish));
  const inventedNumber = groundSummaryInRecords("طلبك رقم 9981 اتشحن.", RECORDS);
  assert(!inventedNumber.ok && inventedNumber.reason!.startsWith("unsupported_number"), JSON.stringify(inventedNumber));
  const inventedQuote = groundSummaryInRecords("الرسالة فيها «خصم 50%» النهاردة.", RECORDS);
  assert(!inventedQuote.ok, JSON.stringify(inventedQuote));
});

Deno.test("machinery never reaches the summary", () => {
  const verdict = groundSummaryInRecords("الأداة رجعت 3 رسائل، الأولى من نون.", RECORDS);
  assert(!verdict.ok && verdict.reason === "machinery_word", JSON.stringify(verdict));
});

Deno.test("an empty summary is not a summary", () => {
  assertEquals(groundSummaryInRecords("   ", RECORDS).ok, false);
});

Deno.test("his exact summary sentence: the records travel, and invention is refused", () => {
  const asked = "لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة";
  const messages = buildConnectorSummaryMessages(asked, RECORDS);
  assert(messages[1].content.includes(asked), "the request must reach the one call");
  assert(messages[1].content.includes("support@noon.com"), "the first record must reach the one call");
  assert(messages[1].content.includes("notifications@github.com"), "the third record must reach the one call");
  // A faithful summary of the three passes; one extra name or figure does not.
  const faithful = "نون بتقول إن طلبك رقم 4812 اتشحن. تيلدا بتقول فعّل حساب الاستثمار من التطبيق. وجيتهاب بيقول إن الـ merge اتعمل.";
  assert(groundSummaryInRecords(faithful, RECORDS).ok);
  const extra = `${faithful} وكمان رسالة من فودافون عن فاتورة ٣٢٠ جنيه.`;
  assert(!groundSummaryInRecords(extra, RECORDS).ok);
});
