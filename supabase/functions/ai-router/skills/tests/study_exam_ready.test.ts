// Study: the exam-ready skill, ported from the upstream exam-ready. Its whole value is that it never
// leaves the material the student gave and never answers a syllabus topic the notes do not cover.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const MATERIAL = "الخلية هي وحدة بناء الكائن الحي. تحتوي على نواة وسيتوبلازم وغشاء بلازمي. "
  + "النواة تحمل المادة الوراثية، والسيتوبلازم يحتوي العضيات، والغشاء ينظم دخول وخروج المواد. ".repeat(2);

Deno.test("study.exam_ready: no material is refused instead of answered from outside knowledge", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("study.exam_ready", { syllabus: "الخلية" }, ctx);
  assert(!result.ok, "it answered without material");
  assert(result.text.includes("مذكراتك") || result.text.includes("النص"), result.text);
});

Deno.test("study.exam_ready: no syllabus is refused, so it covers exactly what is tested", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("study.exam_ready", { material: MATERIAL }, ctx);
  assert(!result.ok, "it answered without a syllabus");
});

Deno.test("study.exam_ready: the per-topic shape and the no-outside-knowledge rule reach the model", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "study.exam_ready",
    { material: MATERIAL, syllabus: "الخلية\nالنواة", exam_type: "written" },
    ctx,
  );
  assert(result.ok, result.text);
  const system = capture.systems.at(-1) ?? "";
  const user = capture.users.at(-1) ?? "";
  assert(system.includes("تعريف") || system.includes("Definition"), "no definition line");
  assert(system.includes("نقاط") || system.includes("Key"), "no key points");
  assert(system.includes("كلمات") || system.includes("Keywords"), "no keywords line");
  assert(system.includes("سؤال"), "no practice question");
  assert(system.includes("خارج") || system.includes("من عندك"), "no outside-knowledge ban");
  assert(user.includes("الخلية"), "the syllabus did not reach the model");
});

Deno.test("study.exam_ready: an MCQ exam is asked for the MCQ trick instead of a written answer", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "study.exam_ready",
    { material: MATERIAL, syllabus: "الخلية", exam_type: "mcq" },
    ctx,
  );
  assert(result.ok, result.text);
  const system = capture.systems.at(-1) ?? "";
  assert(system.includes("اختيار من متعدد") || system.includes("MCQ"), "no MCQ rule");
});
