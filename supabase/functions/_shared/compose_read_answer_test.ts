// The read answer is composed from the rows, and it names no machinery.
import { assert, assertEquals } from "jsr:@std/assert";
import { composeConnectorReadAnswer } from "./composio.ts";
import { plainReplyAfterRead, READ_WORKED_NO_ANSWER } from "./plumbing.ts";

// Ten messages, so a request that names a number can be checked against it.
const TEN = {
  successful: true,
  data: {
    messages: Array.from({ length: 10 }, (_, i) => ({
      sender: `s${i} <s${i}@example.com>`,
      subject: `subject ${i}`,
      messageTimestamp: `2026-12-${String(13 - i).padStart(2, "0")}T10:00:00Z`,
      preview: { body: `body ${i}` },
    })),
  },
};

const GMAIL_RESULT = {
  data: {
    messages: [
      {
        id: "19b1",
        message_id: "19b1",
        sender: "Vodafone <bills@vodafone.com.eg>",
        subject: "فاتورة ديسمبر",
        date: "2026-12-12T09:14:00Z",
        snippet: "فاتورتك الشهرية جاهزة",
      },
    ],
  },
};

const TOOL_WORDS = /الأداة|أداة|النتيجة|النتائج|رسائل\s+راجعة|tool|connector|api|كيفوما|gmail/iu;

Deno.test("one record becomes one sentence naming sender, subject and day", () => {
  const answer = composeConnectorReadAnswer("gmail", "آخر إيميل جالي", GMAIL_RESULT);
  assert(answer !== null);
  assert(answer!.includes("Vodafone"), answer!);
  assert(answer!.includes("فاتورة ديسمبر"), answer!);
  assert(answer!.includes("2026-12-12"), answer!);
});

Deno.test("the composed answer never narrates a tool", () => {
  for (const request of ["آخر إيميل جالي", "هات آخر 3 إيميلات", "ايه اللي في آخر رسالة؟"]) {
    const answer = composeConnectorReadAnswer("gmail", request, GMAIL_RESULT);
    if (answer === null) continue;
    assert(!TOOL_WORDS.test(answer), `${request} -> ${answer}`);
  }
});

Deno.test("the body is quoted only when the request asks for it", () => {
  const plain = composeConnectorReadAnswer("gmail", "آخر إيميل جالي", GMAIL_RESULT)!;
  const withBody = composeConnectorReadAnswer("gmail", "ايه مكتوب في آخر إيميل؟", GMAIL_RESULT)!;
  assert(!plain.includes("فاتورتك الشهرية"), plain);
  assert(withBody.includes("فاتورتك الشهرية"), withBody);
});

Deno.test("several records become a list, and nothing becomes null", () => {
  const many = {
    data: {
      messages: [
        { sender: "A <a@x.com>", subject: "واحد", date: "2026-12-10T10:00:00Z" },
        { sender: "B <b@x.com>", subject: "اتنين", date: "2026-12-11T10:00:00Z" },
      ],
    },
  };
  const answer = composeConnectorReadAnswer("gmail", "هات آخر إيميلين", many)!;
  assert(answer.includes("واحد") && answer.includes("اتنين"), answer);
  assertEquals(composeConnectorReadAnswer("gmail", "آخر إيميل", { data: { messages: [] } }), null);
  assertEquals(composeConnectorReadAnswer("gmail", "آخر إيميل", null), null);
});

Deno.test("the composed answer survives the exit filter unchanged", () => {
  // The whole point of composing from the rows: nothing for the plumbing filter to find, so the
  // person never lands on the empty-read sentence.
  for (const request of ["آخر إيميل جالي", "ايه مكتوب في آخر إيميل؟"]) {
    const answer = composeConnectorReadAnswer("gmail", request, GMAIL_RESULT)!;
    const served = plainReplyAfterRead(answer);
    assert(served === answer, `the filter rewrote the composed answer: ${served}`);
    assert(served !== READ_WORKED_NO_ANSWER, "the composed answer fell back to the empty-read sentence");
  }
});

Deno.test("every composed shape survives the exit filter unchanged", () => {
  // The whole point of composing from the rows: nothing for the plumbing filter to find, so the
  // person never lands on the empty-read sentence, on any of the shapes he sends.
  const asked = [
    "هاتلي آخر إيميل وصلني، وعايز أعرف مين اللي بعته والموضوع",
    "هات آخر ٣ رسائل",
    "لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة",
  ];
  for (const request of asked) {
    const answer = composeConnectorReadAnswer("gmail", request, TEN)!;
    const served = plainReplyAfterRead(answer);
    assert(served === answer, `the filter rewrote the answer for ${request}: ${served}`);
    assert(served !== READ_WORKED_NO_ANSWER, `the answer for ${request} fell back to the empty-read sentence`);
  }
});
