// supabase/functions/ai-router/agent/steps_test.ts
//
// The step stream. Three things are tested here and nothing else: a secret never becomes an event,
// the collapsed view is a short human line, and opening a step shows its detail.

import { makeStep, redact, sanitiseLine, STEP_LIMITS, StepStream } from "./steps.ts";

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

  const rows = stream.forUi();
  check(rows.length === 2, `the collapsed view has ${rows.length} rows`);
  check(rows.every((row) => !("detail" in row)), "the collapsed view leaked detail");
  check(rows.every((row) => row.line.length <= STEP_LIMITS.line), "a row is longer than one line");
  check(rows[1].line === "بيدور في ملفاتك", "the row is not the words the person should read");

  const opened = stream.expand(rows[1].id);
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
    stream.push({ stage: "acting", line: `خطوة رقم ${index + 1}` });
  }
  check(stream.all().length === STEP_LIMITS.events, `the stream holds ${stream.all().length} events`);
  check(stream.truncated, "the stream does not say it was cut");
  check(stream.push({ stage: "acting", line: "خطوة زيادة" }) === null, "the stream accepted an event past its cap");
});
