// The answer to a read, in the shape he asked for: a heading, then one item per line, with what each
// one actually says. And a code, quoted exactly, only when the mail itself says it is a code.
import { assert, assertEquals } from "jsr:@std/assert";
import { composeConnectorReadAnswer, findCode, counted } from "./composio.ts";
import { toTelegramHtml } from "../telegram-webhook/markdown.ts";

const SAP = "Read the Innovation Guide to learn more about the newest capabilities and tools accelerating AI-powered business transformation. SAP empowers developers to drive the Business AI revolution SAP brings";
const ADALO = "This newsletter reviews the most recent launches and changes in Adalo. From feature templates to help resources and more! Don't miss out. Adalo March 2024 Newsletter Banner (https://cFlD804.na1.hubspotlinks.com/Ctc/T+113 ) The Latest in Feature Templates";

function inbox(count: number) {
  const messages = [];
  for (let index = 0; index < count; index += 1) {
    messages.push(index === 0
      ? { message_id: "1", from: "SAP TechEd <sap@mailsap.com>", subject: "Big news from SAP TechEd!", date: "2025-11-05T16:46:37Z", body: SAP }
      : { message_id: String(index + 1), from: `Sender ${index} <s${index}@example.com>`, subject: `Subject ${index}`, date: "2024-03-06T07:02:27Z", body: ADALO });
  }
  return { data: { messages } };
}

Deno.test("five emails read as five lines, each with what it says", () => {
  const answer = composeConnectorReadAnswer("gmail", "لخصيلي اخر خمس ايميل التي اتبعتتلي على الجيميل", inbox(5)) ?? "";
  const numbered = answer.split("\n").filter((line) => /^\d+\. من /.test(line));
  assertEquals(numbered.length, 5, "each message is its own numbered line");
  const said = answer.split("\n").filter((line) => line.trim().startsWith("مكتوب فيها:"));
  assertEquals(said.length, 5, "each message carries a line of what it says");
  // «خمس» is five: the count comes from the word, not only from a digit.
  assert(answer.includes("5 رسائل"), `the count must be five, got: ${answer.split("\n")[0]}`);
  assert(!answer.includes("<sap@mailsap.com>"), "the list names the sender, not the header address");
});

Deno.test("the answer is Telegram formatting, not literal asterisks", () => {
  const answer = composeConnectorReadAnswer("gmail", "اخر بريد من جميل", inbox(2)) ?? "";
  const html = toTelegramHtml(answer);
  assert(html.includes("<b>"), `the heading must be bold: ${html.slice(0, 120)}`);
  assert(!html.includes("**"), "no asterisks reach the person");
  assert(html.includes("\n1. "), "the items stay on their own lines");
});

Deno.test("the body is read out, and its links are not", () => {
  // «اخر ايميلين» is two messages. The question's own count decides how many are read out, so this
  // fixture asks for two instead of leaning on the old default of ten.
  const answer = composeConnectorReadAnswer("gmail", "اخر ايميلين من جميل", inbox(2)) ?? "";
  assert(answer.includes("Innovation Guide"), "the body of the first message is quoted");
  assert(answer.includes("newsletter reviews the most recent launches"), "and so is the second");
  assert(!answer.includes("http"), "tracking links are not part of what the message says");
});

Deno.test("a code is quoted exactly when the mail says it is a code", () => {
  const answer = composeConnectorReadAnswer("gmail", "هجيب لك كود على الجيميل ابعثيه لي", {
    data: { messages: [{ message_id: "9", from: "GitHub <noreply@github.com>", subject: "Your verification code", date: "2026-12-13T22:59:00Z", body: "Your one-time code is 481920. It expires in 10 minutes." }] },
  }) ?? "";
  assert(answer.includes("481920"), `the code itself must be there: ${answer}`);
  assert(answer.split("\n")[2] === "481920", "the code stands alone on its line");
});

Deno.test("a year in a newsletter is not a code, and no code is said plainly", () => {
  assertEquals(findCode(ADALO, "New in Adalo this Month"), null);
  const answer = composeConnectorReadAnswer("gmail", "في كود في الجيميل؟", inbox(2)) ?? "";
  assert(answer.includes("مافيش فيهم كود"), `say there is no code: ${answer}`);
});

Deno.test("a CI notification that says verify is not a code", () => {
  // 13 Dec: «Edge» was handed to him as his verification code, read out of a GitHub CI notification.
  // The loose word "verify" made a run name into a code mail, and [A-Z0-9] with the case-insensitive
  // flag matched an ordinary word. A code mail says code, passcode, otp, كود or رمز, and a code
  // carries a digit.
  const subject = "Run failed: Verify Edge Function deployment artifacts - release/v1 (383c583)";
  const body = "Verify Edge Function deployment artifacts workflow run";
  assertEquals(findCode(body, subject), null, "a run name is not a code");
  assertEquals(
    findCode("Your one-time code is 481920. It expires in 10 minutes.", "Your verification code"),
    "481920",
    "a mail that says code still reads",
  );
  assertEquals(
    findCode("Enter 739201 to confirm your sign-in.", "Sign-in to your account"),
    "739201",
    "a sign-in mail that says confirm with digits still reads",
  );
});

Deno.test("Arabic counts are counts, not numbers with a singular noun", () => {
  assertEquals(counted(1, "رسالة"), "رسالة واحدة");
  assertEquals(counted(2, "رسالة"), "رسالتين");
  assertEquals(counted(5, "رسالة"), "5 رسائل");
  assertEquals(counted(15, "رسالة"), "15 رسالة");
});

Deno.test("a quoted line that stops mid-word says it stopped", () => {
  // 14 Dec: the body line ended "N26 brings banking and inv" - the vendor's own snippet, passed
  // through unchanged because it was short enough to look complete.
  const answer = composeConnectorReadAnswer("gmail", "اخر بريد من N26", {
    data: {
      messages: [{
        message_id: "1",
        from: "N26 <no-reply@n26.com>",
        subject: "Your account",
        date: "2026-12-14T08:00:00Z",
        body: "N26 brings banking and inv",
      }],
    },
  }) ?? "";
  assert(answer.includes("N26 brings banking and inv…"), `the quote must show it stopped: ${answer}`);
});
