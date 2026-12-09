// Voice family: the transcripts are already text by the time a skill sees them, so what is proven
// is the floor for each mode and that an interview turn carries the job and the answer forward.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const MEETING = "اجتمعنا اليوم لمراجعة خطة الربع القادم، واتفقنا على تأجيل حملة الإطلاق أسبوعين، وأن يتولى محمد تجهيز التقرير المالي قبل نهاية الشهر.";

Deno.test("voice.meeting_notes: turns a transcript into minutes, refuses a fragment", async () => {
  const short = stubCtx();
  const refused = await runSkill("voice.meeting_notes", { text: "اجتماع قصير" }, short.ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "too_short");
  assertEquals(short.capture.calls, 0);

  const { ctx } = stubCtx("محضر: تأجيل الحملة أسبوعين.");
  const result = await runSkill("voice.meeting_notes", { text: MEETING }, ctx);
  assertEquals(result.ok, true, result.text);
});

Deno.test("voice.voice_summary: summarises a real transcript, refuses a fragment", async () => {
  const refused = await runSkill("voice.voice_summary", { text: "كلام قصير" }, stubCtx().ctx);
  assertEquals(refused.refused, "too_short");
  const { ctx } = stubCtx("الخلاصة: تأجيل الحملة.");
  const result = await runSkill("voice.voice_summary", { text: MEETING }, ctx);
  assertEquals(result.ok, true);
});

Deno.test("voice.notes: lecture notes need a lecture-sized transcript", async () => {
  const refused = await runSkill("voice.notes", { text: MEETING }, stubCtx().ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "too_short");
  const { ctx } = stubCtx("ملاحظات المحاضرة");
  const result = await runSkill("voice.notes", { text: MEETING.repeat(3) }, ctx);
  assertEquals(result.ok, true);
});

Deno.test("voice.interview: needs the job, and carries the job and the answer into the turn", async () => {
  const noJob = await runSkill("voice.interview", { job: " ", answer: "ابدأ" }, stubCtx().ctx);
  assertEquals(noJob.ok, false);
  assertEquals(noJob.refused, "no_job");

  const { ctx, capture } = stubCtx("قوة: واضحة. ضعف: بلا رقم. حسّن: أضف مثالاً.\nالسؤال التالي: حدثني عن أصعب قرار.");
  const result = await runSkill("voice.interview", { job: "محاسب في شركة توصيل", answer: "أدير التقارير الشهرية وحدي" }, ctx);
  assertEquals(result.ok, true, result.text);
  assert(capture.users[0].includes("محاسب في شركة توصيل"), capture.users[0]);
  assert(capture.users[0].includes("أدير التقارير الشهرية وحدي"), capture.users[0]);
});
