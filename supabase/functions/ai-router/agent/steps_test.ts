// supabase/functions/ai-router/agent/steps_test.ts
//
// The step stream. Three things are tested here and nothing else: a secret never becomes an event,
// the collapsed view is a short human line, and opening a step shows its detail.

import { isEgyptian, redact, sanitiseLine, STEP_LIMITS, StepStream } from "./steps.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a secret never reaches an event, wherever it sits", () => {
  const secrets = ["correct-horse-battery-staple"];
  const stream = new StepStream(secrets);
  const event = stream.push({
    stage: "acting",
    line: "بجهّز الرسالة بـ sk-live-9f8e7d6c5b4a3210",
    detail: {
      tool: "gmail.create_draft",
      note: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc password=hunter2 " +
        "والقيمة correct-horse-battery-staple جوه النص",
      metrics: { chars: 120 },
    },
  });

  check(event, "the step was dropped instead of filtered");
  const whole = JSON.stringify(event);
  for (const secret of [
    "sk-live-9f8e7d6c5b4a3210",
    "eyJhbGciOiJIUzI1NiJ9",
    "hunter2",
    "correct-horse-battery-staple",
  ]) {
    check(!whole.includes(secret), `a secret survived into the event: ${secret.slice(0, 8)}…`);
  }
  check(whole.includes("[محجوب]"), "the secret was removed without leaving a mask");
});

Deno.test("a github token and a private key are masked too", () => {
  const text = redact("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----");
  check(!text.includes("ghp_"), "a github token survived");
  check(!text.includes("MIIEow"), "a private key survived");
});

Deno.test("the line never carries a tool name, and a line that is only a tool name is refused", () => {
  const line = sanitiseLine("بيدور باستخدام gmail.search في البريد");
  check(line, "a human line was thrown away");
  check(!line!.includes("gmail.search"), "the line kept the tool name");
  check(line!.includes("بيدور"), "the line lost the words that matter");

  check(sanitiseLine("gmail.search") === null, "a line that is only a tool name was accepted");
  check(sanitiseLine("GMAIL_FETCH_EMAILS") === null, "a line that is only a slug was accepted");
  check(sanitiseLine("https://example.com/x") === null, "a line that is only a URL was accepted");
});

Deno.test("the collapsed view is one short line and carries no detail", () => {
  const stream = new StepStream();
  stream.push({ stage: "thinking", line: "بفكر في الطلب", at: 10 });
  stream.push({
    stage: "acting",
    line: "بيدور في ملفاتك",
    at: 900,
    detail: { tool: "drive.search", metrics: { files: 3 }, note: "لقيت 3 ملفات" },
  });

  const view = stream.forUi();
  check(view.rows.length === 2, `the collapsed view has ${view.rows.length} rows`);
  check(view.rows.every((row) => !("detail" in row)), "the collapsed view leaked detail");
  check(view.rows.every((row) => row.line.length <= STEP_LIMITS.line), "a row is longer than one line");
  check(view.rows[1].line === "بيدور في ملفاتك", "the row is not the words the person should read");

  const opened = stream.expand(view.rows[1].id);
  check(opened?.detail?.tool === "drive.search", "opening the step does not show the tool");
  check(opened?.detail?.metrics?.files === 3, "opening the step does not show the numbers");
  check(stream.expand("nope") === undefined, "opening a step that does not exist returned something");
});

Deno.test("a long line is clipped to one line, not wrapped", () => {
  const stream = new StepStream();
  const event = stream.push({ stage: "reporting", line: "بكتب الرد ".repeat(40) });
  check(event, "the step was dropped");
  check(event!.line.length <= STEP_LIMITS.line, `the line is ${event!.line.length} characters`);
  check(event!.line.endsWith("…"), "a clipped line does not show that it was clipped");
});

Deno.test("the stream is bounded and says when it was cut", () => {
  const stream = new StepStream();
  for (let index = 0; index < STEP_LIMITS.events + 10; index += 1) {
    stream.push({ stage: "acting", line: `بكمل خطوة رقم ${index + 1}` });
  }
  check(stream.all().length === STEP_LIMITS.events, `the stream holds ${stream.all().length} events`);
  check(stream.truncated, "the stream does not say it was cut");
  check(stream.push({ stage: "acting", line: "بكمل خطوة زيادة" }) === null, "the stream accepted an event past its cap");
});

Deno.test("a فصحى line is refused exactly like a slug", () => {
  check(sanitiseLine("جارٍ تنفيذ الخطوة المطلوبة") === null, "a فصحى line was accepted");
  check(sanitiseLine("سيتم إرسال الرد الآن") === null, "a فصحى line was accepted");
  check(sanitiseLine("لم يتم العثور على ملفات") === null, "a فصحى line was accepted");
  check(!isEgyptian("يتم تجهيز الملف"), "a فصحى line was read as Egyptian");
  check(isEgyptian("بجهّز الملف"), "an Egyptian line was not read as Egyptian");
  const line = sanitiseLine("بجهّز الملف دلوقتي");
  check(line === "بجهّز الملف دلوقتي", "a good Egyptian line was changed");
});

Deno.test("one harakah inside a verb does not cost the person the step", () => {
  // "برتّب" is "برتب" with a shadda. Before the diacritics were part of the word, the detector
  // read this as non-Egyptian and the row was dropped: the person lost a step they asked to see.
  check(isEgyptian("برتّب الشغل على مهام"), "a verb with a shadda was not read as Egyptian");
  check(sanitiseLine("برتّب الشغل على مهام") === "برتّب الشغل على مهام", "the row was dropped");
});

Deno.test("a technical word an Egyptian would say in English stays in English", () => {
  const line = sanitiseLine("براجع الـ dashboard قبل ما أبعته");
  check(line, "a line with an English technical word was thrown away");
  check(line!.includes("dashboard"), "the English technical word was removed");
});

Deno.test("a step waiting on him is visible without opening anything", () => {
  const stream = new StepStream();
  stream.push({ stage: "planning", line: "بستنى موافقتك على الخطوة", status: "waiting" });
  const view = stream.forUi();
  check(view.rows.length === 1, "the waiting step is missing from the view");
  check(view.rows[0].status === "waiting", "the row does not say it is waiting on him");
  check(!("detail" in view.rows[0]), "the waiting row carries detail");
});

Deno.test("the collapsed view shows six rows and folds the rest into one line", () => {
  const stream = new StepStream();
  for (let index = 0; index < 20; index += 1) {
    stream.push({ stage: "acting", line: `بكمل خطوة رقم ${index + 1}` });
  }
  const view = stream.forUi();
  check(view.rows.length === STEP_LIMITS.rows, `the view shows ${view.rows.length} rows`);
  check(view.hidden === 14, `the view hides ${view.hidden} rows instead of 14`);
  check(view.moreLine === "و١٤ خطوة تانية", `the counting line reads "${view.moreLine}"`);

  const all = stream.forUi({ all: true });
  check(all.rows.length === 20, "opening the rest does not show every step");
  check(all.hidden === 0, "the opened view still reports hidden rows");
});

Deno.test("the fold never hides a step that ended badly", () => {
  const stream = new StepStream();
  const line = "بجهز الحاجة اللي طلبتها مني";
  for (let index = 0; index < 7; index += 1) stream.push({ stage: "acting", line, status: "done" });
  stream.push({ stage: "acting", line: "الخطوة دي وقفت", status: "failed" });
  for (let index = 0; index < 4; index += 1) stream.push({ stage: "acting", line, status: "done" });

  const view = stream.forUi();
  check(view.rows.length === 6, `rows: ${view.rows.length}`);
  check(view.rows.some((row) => row.status === "failed"), "the failed row is behind the fold");
  check(view.hidden === 12 - 6, `hidden: ${view.hidden}`);
});

Deno.test("a long errand shows its latest work, not only its first step", () => {
  const stream = new StepStream();
  stream.push({ stage: "thinking", line: "بفكر في الطلب الأول", status: "done" });
  stream.push({ stage: "planning", line: "بختار الخطوات اللي هتنفّذ", status: "done" });
  for (let index = 0; index < 6; index += 1) {
    stream.push({ stage: "acting", line: `بخلص الخطوة رقم ${index + 1}`, status: "done" });
  }
  stream.push({ stage: "reviewing", line: "براجع الرد قبل ما أبعته", status: "done" });
  const view = stream.forUi();
  check(view.rows.length === STEP_LIMITS.rows, `rows: ${view.rows.length}`);
  check(view.rows.some((row) => row.line === "بخلص الخطوة رقم 6"), "the newest work step is behind the fold");
  check(view.rows.some((row) => row.line === "براجع الرد قبل ما أبعته"), "the last row is behind the fold");
  check(view.rows[0].line === "بفكر في الطلب الأول", "the view no longer says where the turn started");
  check(view.hidden === 9 - 6, `hidden: ${view.hidden}`);
});

Deno.test("the fold always keeps the last row", () => {
  const stream = new StepStream();
  const line = "بجهز الحاجة اللي طلبتها مني";
  for (let index = 0; index < 9; index += 1) stream.push({ stage: "acting", line, status: "done" });
  const last = stream.push({ stage: "reporting", line: "بكتب الرد النهائي لك", status: "done" })!;
  const view = stream.forUi();
  check(view.rows.some((row) => row.id === last.id), "the last row is behind the fold");
});

Deno.test("a turn that ends waiting on him shows the waiting row", () => {
  const stream = new StepStream();
  const line = "بجهز الحاجة اللي طلبتها مني";
  for (let index = 0; index < 8; index += 1) stream.push({ stage: "acting", line, status: "done" });
  stream.push({ stage: "acting", line: "محتاج موافقتك على الخطوة دي", status: "waiting" });
  const view = stream.forUi();
  check(view.rows.some((row) => row.status === "waiting"), "the row waiting on him is behind the fold");
});
