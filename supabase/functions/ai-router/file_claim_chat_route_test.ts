/**
 * The chat path may not delete a document answer, measured on the turn that lost one.
 *
 * On 17 Dec at 13:12 the turn «لخص الملف» served one line and nothing else:
 * «ملحوظة: ما اتعملش ملف فعلي في الرد ده ... اعتبر أي كلام فوق عن ملف أو رابط غير صحيح.»
 * The invoice was in the reply; the note replaced it. The stage that did it was
 * `guardFileClaims(content, [], ...)` on the chat path: a file guard handed a constant empty file
 * list, on a path that runs no tools and therefore produces no files. It had nothing to compare a
 * claim against and one thing it could do - delete the sentences that mentioned a file.
 *
 * Two things are asserted here, and both can go red:
 *
 *   1. Wiring: the guard runs once, on the agent path, with the files the turn produced. It is not
 *      called anywhere with a constant, and the stage row that made one rewrite look like two
 *      (`answer_stage:file_claims`) is gone.
 *   2. Behaviour: five document answers, each shaped the way a model actually writes an invoice
 *      summary - including the shapes that lost the invoice - come out of the chat path's remaining
 *      text steps with the amount and the date in them and no note.
 *
 * The steps below are the ones index.ts applies to `content` between the model's text and the stored
 * reply, in its order, minus the three that need a live turn (the refusal gate, the sensitive-paste
 * check, the leak check). The figure gate is included because it is the other step that reads a
 * number: it is given the invoice the turn read, which is what the route gives it.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripEmptyPromise, stripMachineryTalk, stripUnrunActionClaim } from "../_shared/action_claims.ts";
import { guardChatAnswer } from "../_shared/egyptian_persona.ts";
import { withoutEmptyLinkPromise } from "../_shared/connect_link.ts";
import { figuresMustHaveRowsWithAttachments, turnEvidenceRows } from "../_shared/price_answer.ts";
import { stripInstructionEchoes } from "../_shared/instruction_echo.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

// The file the turn read, and the two facts the answer must still carry.
const INVOICE = [
  "فاتورة شركة النور للتصدير",
  "تاريخ الإصدار: 3 ديسمبر 2026",
  "آخر ميعاد للسداد: 20 ديسمبر 2026",
  "الإجمالي: 51,300 جنيه",
].join("\n");

/** The chat path's text steps, in the order index.ts runs them. */
function chatPathText(raw: string): string {
  let content = raw;
  const machinery = stripMachineryTalk(content);
  if (machinery.removed) content = machinery.text;
  const promise = stripEmptyPromise(content, { jobRunning: false });
  if (promise.removed) content = promise.text;
  const linkless = withoutEmptyLinkPromise(content);
  if (linkless.removed) content = linkless.text;
  const unrun = stripUnrunActionClaim(content);
  if (unrun.phrase) content = unrun.text;
  const echo = stripInstructionEchoes(content);
  if (echo.removed.length > 0) content = echo.text;
  content = guardChatAnswer(content);
  const evidence = turnEvidenceRows({ attachmentTexts: [], documentTexts: [INVOICE] });
  const figures = figuresMustHaveRowsWithAttachments(content, evidence, 1, "فاتورة-النور.pdf");
  if (figures.verdict.replaced) content = figures.verdict.text;
  return content;
}

/** Five document answers, each in a shape a model writes for «خد الملف ده ولخصه». */
const DOCUMENT_TURNS: ReadonlyArray<{ note: string; text: string }> = [
  {
    note: "the file is named first, as the attached file",
    text: "الملف المرفق فاتورة شركة النور للتصدير.\nالمبلغ الإجمالي 51,300 جنيه، وآخر ميعاد للسداد 20 ديسمبر 2026.",
  },
  {
    note: "the extraction is claimed before the content",
    text: "تم استخراج البيانات من الملف اللي بعتّه.\nالإجمالي: 51,300 جنيه.\nآخر ميعاد للسداد: 20 ديسمبر 2026.",
  },
  {
    note: "the summary, then an offer",
    text: "الفاتورة اللي بعتّها من شركة النور للتصدير، المبلغ الإجمالي 51,300 جنيه وآخر ميعاد للسداد 20 ديسمبر 2026. تحب أعملك ملف بملخص؟",
  },
  {
    note: "a lead-in line and a list",
    text: "لخصت لك الملف:\n- الشركة: النور للتصدير\n- الإجمالي: 51,300 جنيه\n- آخر ميعاد للسداد: 20 ديسمبر 2026",
  },
  {
    note: "the amount first, the file mentioned at the end",
    text: "الإجمالي 51,300 جنيه، والسداد قبل 20 ديسمبر 2026.\nمحتوى الملف كله في الملخص ده.",
  },
];

Deno.test("five document answers keep the amount and the date, and carry no note", () => {
  const failures: string[] = [];
  for (const turn of DOCUMENT_TURNS) {
    const served = chatPathText(turn.text);
    if (!/51[.,٬]?300/u.test(served)) failures.push(`${turn.note}: the amount is gone -> ${served}`);
    if (!/20\s*ديسمبر/u.test(served)) failures.push(`${turn.note}: the date is gone -> ${served}`);
    if (/ملحوظة/u.test(served)) failures.push(`${turn.note}: a note reached the person -> ${served}`);
    if (/اعتبر/u.test(served)) failures.push(`${turn.note}: the reply was disowned -> ${served}`);
  }
  assertEquals(failures, [], failures.join("\n"));
});

Deno.test("the file guard is called once, with the files the turn produced", () => {
  const calls = ROUTER.split("guardFileClaims(").length - 1;
  // One call site: the agent path, where `producedFiles` is the turn's own result.
  assertEquals(calls, 1, `guardFileClaims is called ${calls} times in index.ts`);
  assert(
    ROUTER.includes("guardFileClaims(content, producedFiles, latestUserMessage)"),
    "the guard is no longer given the turn's own produced files",
  );
  // A guard handed a constant is not a check: on a path with no file list it can only delete.
  const constant = ROUTER.match(/guardFileClaims\([^)]*\[\][^)]*\)/gu) ?? [];
  assertEquals(constant, [], `a file guard is still called with a constant: ${constant.join(" | ")}`);
});

Deno.test("the stage row that made one rewrite look like two is gone", () => {
  assertEquals(ROUTER.includes('recordAnswerStage("file_claims"'), false, "the file_claims stage row is back");
  assertEquals(
    ROUTER.includes('recordAnswerStage("final_vs_model", rawModelText, content)'),
    true,
    "the model-vs-served row is what shows a reply was rewritten, and it is gone",
  );
});
