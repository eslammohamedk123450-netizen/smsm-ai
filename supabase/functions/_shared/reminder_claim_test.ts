import { reminderClaimWithoutStep } from "./reminder_claim.ts";

const noSteps: { tool: string; status: string }[] = [];
const withStep = [{ tool: "task.create", status: "ok" }];
const failedStep = [{ tool: "task.create", status: "failed" }];

Deno.test("a promise with no task.create step is caught", () => {
  const promises = [
    "هعملك تذكير تشرب مياه بعد دقيقتين.",
    "حاضر، هنبّهك تروح تنام بعد ١٥ دقيقة.",
    "هفكرك تكلم أمك بعد أربع دقايق.",
    "تمام، التذكير اتعمل وهيوصلك الساعة الواحدة والربع.",
    "ظبطت لك تذكير بكرة الصبح.",
  ];
  for (const text of promises) {
    if (!reminderClaimWithoutStep(text, noSteps)) throw new Error(`a promise must be caught: ${text}`);
    if (!reminderClaimWithoutStep(text, failedStep)) throw new Error(`a failed step is not a reminder: ${text}`);
    if (reminderClaimWithoutStep(text, withStep)) throw new Error(`a completed step makes the promise true: ${text}`);
  }
});

Deno.test("a mention, a denial or an offer passes untouched", () => {
  const innocent = [
    "مفيش أداة تذكير متاحة عندي في هذه الخطوة.",
    "التذكير مش متاح دلوقتي.",
    "تحب أعملك تذكير؟",
    "فكريني بعد دقيقتين أشرب مياه",
    "التذكير مفيد لو عايز تفتكر حاجة.",
    "حاضر، الساعة ١:٠٥ تقصد الصبح ولا بالليل؟",
    // A hedge that contains a promise shape and takes it back in the same sentence. Without the
    // denial guard this would be rewritten, and rewriting an honest hedge is its own harm.
    "هوصلّك تذكير بس مش متأكد إنه اتسجل، فمتعتمدش عليه.",
  ];
  for (const text of innocent) {
    if (reminderClaimWithoutStep(text, noSteps)) throw new Error(`an innocent sentence must pass: ${text}`);
  }
});
