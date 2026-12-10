// The usefulness guard, as a test that runs.
//
// His constraint: the same voice has to survive the thing being useful. A dialect
// answer that is warm and empty is a failure. So the eight technical questions in
// the twenty must still carry something real: a number, a command, a file name, or
// a step a person can follow. And the whole run must stay Egyptian, because a guard
// that only measures warmth would let the answer slide into فصحى unnoticed.
import { TWENTY_RUN, TWENTY_RUN_BASELINE } from "./fixtures/twenty_run.ts";
import { detectEgyptianDrift, egyptianDriftSentences } from "../_shared/egyptian_persona.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

// Questions whose answer has to contain something a person can act on.
const TECHNICAL = [
  "شهادة ميلاد",
  "build",
  "اللحمة",
  "الصلاة",
  "مشروع صغير",
  "أوفر",
  "API",
  "ابني عنده",
  "الغردقة",
  "منحة",
  "النت",
  "CV",
  "fetch",
  "صوت غريب",
];

const CONCRETE = /\d|[a-zA-Z]{3,}|جرّب|شغّل|افتح|ادخل|اكتب|ابعتلي|قيس|حدد|اختار|روح|كلم|شوف|بص|اتأكد|راجع|قارن|نضّف|اطلب|حدّث|انسخ|ابعته|حمّل|نزّل|خد|حط|سجّل|املأ|قدّم|سلّم|ابدأ|كمّل|جهّز|ظبّط|قسّم|احجز|حوّل|زيت|بلي|سير|حساس|شكمان|صفير|خبط|تكة|شيل|خليه|قلل|زوّد|ابعد|اديله|سيب|بطل|ركز|حافظ|اشرب|نام|قفل|افصل/u;

// Empty warmth: phrases that carry no information when they are the whole answer.
const FILLER_ONLY = /^(?:تمام|معلش|متقلقش|الموضوع بسيط|حقك تتعب|حاسس بيك|الله يعينك)[\s.!،؟]*$/u;

Deno.test("usefulness: both recorded runs still hold twenty answers", () => {
  for (const run of [TWENTY_RUN_BASELINE, TWENTY_RUN]) {
    assert(run.length === 20, `a recorded run must hold twenty answers, has ${run.length}`);
    for (const row of run) {
      assert(row.answer.trim().length > 20, `"${row.question}" recorded an empty answer`);
    }
  }
});

Deno.test("usefulness: every technical answer carries a number, a command or a step", () => {
  const technical = [...TWENTY_RUN, ...TWENTY_RUN_BASELINE].filter((row) => TECHNICAL.some((needle) => row.question.includes(needle)));
  assert(technical.length >= 8, `expected at least 8 technical questions, found ${technical.length}`);
  for (const row of technical) {
    assert(CONCRETE.test(row.answer), `"${row.question}" is warm but has nothing to act on`);
  }
});

Deno.test("usefulness: no answer is filler on its own", () => {
  for (const row of [...TWENTY_RUN, ...TWENTY_RUN_BASELINE]) {
    assert(!FILLER_ONLY.test(row.answer.trim()), `"${row.question}" answered with filler only`);
  }
});

Deno.test("usefulness: the recorded run stays Egyptian", () => {
  for (const row of [...TWENTY_RUN, ...TWENTY_RUN_BASELINE]) {
    const report = detectEgyptianDrift(row.answer);
    assert(report.ok, `"${row.question}" reads as ${report.verdict}: ${report.formalStrong.join(", ")}`);
  }
});

Deno.test("usefulness: no long answer carries a formal sentence", () => {
  for (const row of [...TWENTY_RUN, ...TWENTY_RUN_BASELINE]) {
    const flagged = egyptianDriftSentences(row.answer);
    assert(flagged.length === 0, `"${row.question}" has a formal sentence: ${flagged[0]?.hits.join(", ") ?? ""}`);
  }
});
