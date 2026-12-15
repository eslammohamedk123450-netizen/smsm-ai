// Batch A: the five skills with no equivalent in what we already have - Arabic grammar, a
// dialect-aware translation, Arabic channel copy, MENA localization, and UX copy. Each test drives
// the skill through the runner and asserts what the model is handed, plus a refusal that proves the
// skill is the thing answering.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const ARABIC = "ذهبو الطلاب الي المدرسه وانشاءالله هيرجعو بكره";

Deno.test("writing.arabic_grammar: corrects with a reason table and refuses an empty text", async () => {
  const empty = await runSkill("writing.arabic_grammar", { text: "" }, stubCtx().ctx);
  assert(!empty.ok, "an empty text was accepted");
  const { ctx, capture } = stubCtx();
  const result = await runSkill("writing.arabic_grammar", { text: ARABIC }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("السبب"), "no reason column");
  assert(prompt.includes("الهمزات") || prompt.includes("التاء المربوطة"), "no spelling rules");
  assert(prompt.includes("لهجة") || prompt.includes("عامية"), "no dialect rule");
  assert(prompt.includes(ARABIC.slice(0, 10)), "the text never reached the model");
});

Deno.test("writing.translate: the dialect and Arabizi rules are in the instruction", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("writing.translate", { text: "7abibi، الدنيا ضلمت في عيني", to: "الإنجليزية" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("عربيزي") || prompt.includes("7abibi"), "no Arabizi handling");
  assert(prompt.includes("لهجة") || prompt.includes("عامية"), "no dialect rule");
});

Deno.test("writing.arabic_copy: MSA by default, dialect only with a reason, and no invented claims", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("writing.arabic_copy", { text: "رسالة واتساب لعملاء مصر عن خصم 20%", channel: "واتساب" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("الفصحى"), "no MSA default rule");
  assert(prompt.includes("مراجعة") || prompt.includes("native"), "no native-review gate");
  assert(prompt.includes("لا تخترع") || prompt.includes("متخترعش"), "no invented-claims ban");
});

Deno.test("site.mena_localization: RTL, plurals, numerals and the no-invention rule", async () => {
  const empty = await runSkill("site.mena_localization", { text: "" }, stubCtx().ctx);
  assert(!empty.ok, "an empty request was accepted");
  const { ctx, capture } = stubCtx();
  const result = await runSkill("site.mena_localization", { text: "صفحة دفع لمتجر في مصر", locale: "ar-EG" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("RTL") || prompt.includes("من اليمين"), "no RTL rule");
  assert(prompt.includes("جمع") || prompt.includes("plural"), "no plural rule");
  assert(prompt.includes("أرقام") || prompt.includes("numerals"), "no numeral rule");
  assert(prompt.includes("لا تخترع") || prompt.includes("مصدر"), "no source rule");
});

Deno.test("design.ux_copy: the error and CTA patterns reach the model", async () => {
  const empty = await runSkill("design.ux_copy", { text: "" }, stubCtx().ctx);
  assert(!empty.ok, "an empty request was accepted");
  const { ctx, capture } = stubCtx();
  const result = await runSkill("design.ux_copy", { text: "رسالة خطأ لما الكارت يترفض" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("إيه اللي حصل") || prompt.includes("اللي حصل"), "no what-happened rule");
  assert(prompt.includes("فعل") || prompt.includes("verb"), "no CTA verb rule");
  assert(prompt.includes("بديل") || prompt.includes("بدائل"), "no alternatives rule");
});
