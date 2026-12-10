import {
  approximateTokens,
  classifyEgyptianBuckets,
  EGYPTIAN_BUCKETS,
  EGYPTIAN_EXAMPLE_BANK,
  egyptianExampleBlock,
  formatEgyptianExamples,
  selectEgyptianExamples,
} from "./egyptian_examples.ts";
import { detectEgyptianDrift, egyptianDriftSentences } from "./egyptian_persona.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("bank: every bucket has ten pairs and ids are unique", () => {
  const ids = new Set<string>();
  for (const bucket of EGYPTIAN_BUCKETS) {
    const count = EGYPTIAN_EXAMPLE_BANK.filter((pair) => pair.bucket === bucket).length;
    assert(count >= 10, `${bucket} has ${count} pairs, needs at least 10`);
  }
  for (const pair of EGYPTIAN_EXAMPLE_BANK) {
    assert(!ids.has(pair.id), `duplicate id ${pair.id}`);
    ids.add(pair.id);
  }
});

Deno.test("bank: every answer passes the drift guard", () => {
  for (const pair of EGYPTIAN_EXAMPLE_BANK) {
    const report = detectEgyptianDrift(pair.a);
    assert(report.ok, `${pair.id} reads as ${report.verdict}: ${report.formalStrong.join(", ")}`);
  }
});

Deno.test("bank: no answer carries a phone number, an email or a personal name placeholder", () => {
  const forbidden = /\+?\d{6,}|@[\w.]+\.\w+|\b(?:محمد|أحمد|محمود|مصطفى|خالد)\b/u;
  for (const pair of EGYPTIAN_EXAMPLE_BANK) {
    assert(!forbidden.test(pair.a), `${pair.id} carries something private`);
  }
});

Deno.test("bank: a technical answer always carries a concrete token", () => {
  const concrete = /\d|[a-zA-Z]{2,}|جرّب|شغّل|افتح|ادخل|اكتب|ابعتلي|قيس|حدد|اختار|روح|كلم|شوف|بص|اتأكد|راجع|قارن|نضّف|اطلب|حدّث|انسخ|ابعته|حمّل|نزّل|خد|حط|سجّل|املأ|قدّم|سلّم|ابدأ|كمّل|جهّز|ظبّط|قسّم|احجز|حجز|حول|حوّل/u;
  // An explanation can be useful without a step or a number, as long as it names
  // the thing it is explaining; a debugging or paperwork answer has to carry a move.
  const technicalNoun = /دالة|متغير|array|object|promise|state|component|token|caching|sql|nosql|deployment|كود|بيانات|سيرفر|ملف/iu;
  for (const pair of EGYPTIAN_EXAMPLE_BANK.filter((entry) => ["tech-debug", "paperwork"].includes(entry.bucket))) {
    assert(concrete.test(pair.a), `${pair.id} is warm but empty: no step and no number`);
  }
  for (const pair of EGYPTIAN_EXAMPLE_BANK.filter((entry) => entry.bucket === "code-explain")) {
    assert(concrete.test(pair.a) || technicalNoun.test(pair.a), `${pair.id} explains nothing`);
  }
});

Deno.test("bank: a long example walks through steps and stays readable", () => {
  const longPairs = EGYPTIAN_EXAMPLE_BANK.filter((pair) => pair.length === "long");
  assert(longPairs.length >= 3, `expected at least 3 long examples, found ${longPairs.length}`);
  for (const pair of longPairs) {
    const steps = (pair.a.match(/\n\d\./gu) ?? []).length;
    assert(steps >= 3, `${pair.id} is marked long but has ${steps} numbered steps`);
    assert(pair.a.length < 1200, `${pair.id} is too long to inject`);
  }
});

Deno.test("bank: an answer stays close to the length of what it answers", () => {
  for (const pair of EGYPTIAN_EXAMPLE_BANK.filter((entry) => entry.length !== "long")) {
    assert(pair.a.length <= Math.max(200, pair.q.length * 8), `${pair.id} rambles`);
  }
});

Deno.test("retrieval: a build failure gets the debugging examples", () => {
  const pairs = selectEgyptianExamples("الـ build بيفشل على السيرفر ومش عارف السبب");
  assert(pairs.length > 0 && pairs.length <= 4, `expected 1-4 pairs, got ${pairs.length}`);
  assert(pairs[0].bucket === "tech-debug", `expected tech-debug first, got ${pairs[0].bucket}`);
});

Deno.test("retrieval: an emotional message gets the stress examples, not the technical ones", () => {
  const pairs = selectEgyptianExamples("أنا مضايق من الشغل ومش قادر أكمل");
  assert(pairs.some((pair) => pair.bucket === "work-stress"), "the stress bucket must be represented");
  assert(!pairs.some((pair) => pair.bucket === "tech-debug"), "no debugging examples on an emotional message");
});

Deno.test("retrieval: a message that matches nothing still gets a register anchor", () => {
  const pairs = selectEgyptianExamples("كمّل");
  assert(pairs.length > 0, "there is always something to anchor the register");
  assert(pairs.some((pair) => pair.bucket === "greeting" || pair.bucket === "unsure"), "greeting or unsure anchor expected");
});

Deno.test("retrieval: the block stays inside the token budget", () => {
  // A how-to question carries one long walk-through, so its block is allowed to be
  // bigger; every other question stays under the small budget.
  for (const [question, cap] of [
    ["الـ build بيفشل على السيرفر ومش عارف السبب، بيقولي module not found", 700],
    ["إزاي أقدم على منحة دراسية وأنا بشتغل", 700],
    ["أنا مضايق من الشغل ومش قادر أكمل ومش لاقي وقت لنفسي", 560],
    ["بكام كيلو اللحمة النهاردة", 560],
    ["اشرح لي الفرق بين API و Webhook", 560],
  ] as Array<[string, number]>) {
    const block = egyptianExampleBlock(question);
    assert(block.length > 0, "a matching question must produce a block");
    assert(approximateTokens(block) <= cap, `block for "${question.slice(0, 20)}" costs ${approximateTokens(block)} tokens, cap ${cap}`);
  }
});

Deno.test("retrieval: the block names the pairs it carries and no more", () => {
  const pairs = selectEgyptianExamples("بكام كيلو اللحمة النهاردة");
  const block = formatEgyptianExamples(pairs);
  assert(block.includes("[[suly-egyptian-examples:v1]]"), "the block carries its marker");
  for (const pair of pairs) {
    assert(block.includes(pair.q), `pair ${pair.id} missing from the block`);
  }
  const rendered = (block.match(/- سؤال:/gu) ?? []).length;
  assert(rendered === pairs.length, `block rendered ${rendered} questions for ${pairs.length} pairs`);
});

Deno.test("classifier: Egyptian questions land in the bucket a person would expect", () => {
  const cases: Array<[string, string]> = [
    ["الـ build بيفشل وبيقولي error", "tech-debug"],
    ["اشرح لي الفرق بين API و Webhook", "code-explain"],
    ["بكام كيلو اللحمة النهاردة", "money"],
    ["عايز أطلع شهادة ميلاد بدل فاقد", "paperwork"],
    ["ابني عنده حرارة ومش عايز ياكل", "health-family"],
    ["أنا مضايق من الشغل", "work-stress"],
    ["اكتب لي بوست عن المحل", "writing"],
    ["عايز أسافر الغردقة أسبوع", "egypt-travel"],
    ["إزاي أقدم على منحة دراسية", "study-career"],
    ["أطبخ إيه النهاردة", "food-everyday"],
  ];
  for (const [text, expected] of cases) {
    const buckets = classifyEgyptianBuckets(text);
    assert(buckets[0] === expected, `"${text}" classified as ${buckets.join(",") || "nothing"}, expected ${expected}`);
  }
});

Deno.test("bank: no answer needs the sentence-level repair pass", () => {
  for (const pair of EGYPTIAN_EXAMPLE_BANK) {
    assert(egyptianDriftSentences(pair.a).length === 0, `${pair.id} contains a formal sentence`);
  }
});
