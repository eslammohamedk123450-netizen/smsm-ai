// Learning section. What has to hold every time: a question is only kept when the sentence it came
// from is really in the lesson; an answer is judged on meaning («٢٠» and «20» are the same answer);
// «برافو» comes with the next question in the same reply; and the question he left open is the one
// she asks when he comes back. No database, no network, no keys: the store and the model are stubs.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";
import type {
  AnswerRow,
  LearningStore,
  MaterialRow,
  QuestionRow,
  SessionRow,
} from "../families/learning.ts";
import {
  acceptQuestions,
  normaliseAnswer,
  passageGrounded,
  ruleVerdict,
  splitIntoLessons,
} from "../families/learning.ts";

const USER = "00000000-0000-0000-0000-000000000001";

const MATERIAL_TEXT = [
  "الدرس الأول: الأعداد",
  "الأعداد الصحيحة هي الأعداد اللي بنعد بيها زي ١ و٢ و٣ و٤ و٥ و٦ و٧ و٨ و٩.",
  "الجمع معناه إننا نضم عدد لعدد ونشوف الناتج كام، والنتيجة بنسميها مجموع العددين.",
  "الأعداد بتتكتب من الشمال لليمين في العربي، وبنستخدمها في العد والشراء والقياس كل يوم.",
  "",
  "الدرس التاني: الطرح",
  "الطرح معناه إننا نشيل عدد من عدد تاني، والنتيجة بنسميها الفرق بين العددين.",
  "مثال على الطرح: ٥ - ٢ = ٣، يعني لو عندك ٥ تفاحات وخدت منهم ٢ يفضل عندك ٣.",
  "",
  "الدرس التالت: الجمع البسيط",
  "لو عندك ١٠ وعايز تزود ١٠، الناتج ٢٠.",
  "جمع ١٠ + ١٠ = ٢٠، وده نفس الناتج لو جمعت ١٠ + ١٠ في أي ترتيب.",
].join("\n");

const LESSON_ONE_QUESTIONS = JSON.stringify({
  questions: [
    {
      prompt: "الأعداد الصحيحة هي إيه؟",
      expected: "الأعداد اللي بنعد بيها",
      accepted: ["أعداد العد"],
      passage: "الأعداد الصحيحة هي الأعداد اللي بنعد بيها زي ١ و٢ و٣.",
    },
    {
      prompt: "الجمع معناه إيه؟",
      expected: "ضم عدد لعدد",
      accepted: [],
      passage: "الجمع معناه إننا نضم عدد لعدد ونشوف الناتج كام.",
    },
    {
      // Not in the lesson: a question about a fact the material never stated.
      prompt: "الجذر التربيعي للعدد ٩ كام؟",
      expected: "٣",
      accepted: [],
      passage: "الجذر التربيعي للعدد ٩ يساوي ٣.",
    },
  ],
});

/** An in-memory stand-in for the four rows this family owns. */
function fakeStore(
  seed: { materials?: MaterialRow[]; questions?: QuestionRow[]; answers?: AnswerRow[]; sessions?: SessionRow[] } = {},
) {
  const materials: MaterialRow[] = seed.materials ? seed.materials.map((row) => ({ ...row })) : [];
  const questions: QuestionRow[] = seed.questions ? seed.questions.map((row) => ({ ...row })) : [];
  const answers: AnswerRow[] = seed.answers ? seed.answers.map((row) => ({ ...row })) : [];
  const sessions: SessionRow[] = seed.sessions ? seed.sessions.map((row) => ({ ...row })) : [];
  let counter = 0;
  const store: LearningStore = {
    async insertMaterial(row) {
      counter += 1;
      const material = { ...row, id: `material-${counter}` } as MaterialRow;
      materials.push(material);
      return material;
    },
    async listMaterials(userId) {
      return materials.filter((row) => row.user_id === userId);
    },
    async getMaterial(materialId, userId) {
      return materials.find((row) => row.id === materialId && row.user_id === userId) ?? null;
    },
    async touchMaterial(materialId, userId) {
      const row = materials.find((entry) => entry.id === materialId && entry.user_id === userId);
      if (!row) throw new Error("missing");
      row.updated_at = "2026-12-14T00:00:00Z";
    },
    async insertQuestions(rows) {
      const created = rows.map((row) => {
        counter += 1;
        return { ...row, id: `question-${counter}` } as QuestionRow;
      });
      questions.push(...created);
      return created;
    },
    async listQuestions(materialId, userId) {
      return questions
        .filter((row) => row.material_id === materialId && row.user_id === userId)
        .sort((a, b) => a.position - b.position);
    },
    async recordAnswer(row) {
      answers.push({ ...row, answered_at: "2026-12-14T00:00:00Z" });
    },
    async listAnswers(materialId, userId) {
      return answers.filter((row) => row.material_id === materialId && row.user_id === userId);
    },
    async getSession(materialId, userId) {
      return sessions.find((row) => row.material_id === materialId && row.user_id === userId) ?? null;
    },
    async saveSession(row) {
      const index = sessions.findIndex((entry) => entry.material_id === row.material_id && entry.user_id === row.user_id);
      if (index >= 0) sessions[index] = { ...row };
      else sessions.push({ ...row });
    },
  };
  return { store, materials, questions, answers, sessions };
}

function ctxWith(store: LearningStore, reply?: string | ((call: { system: string; user: string; index: number }) => string)) {
  const { ctx, capture } = stubCtx(reply ?? "{}");
  (ctx as unknown as { learningStore: LearningStore }).learningStore = store;
  return { ctx, capture };
}

function material(overrides: Partial<MaterialRow> = {}): MaterialRow {
  return {
    id: "material-1",
    user_id: USER,
    title: "مادة الحساب",
    source_name: null,
    lesson_count: 3,
    lessons: [
      { position: 1, title: "الأعداد", text: "الأعداد الصحيحة هي الأعداد اللي بنعد بيها زي ١ و٢ و٣." },
      { position: 2, title: "الطرح", text: "الطرح معناه إننا نشيل عدد من عدد تاني. مثال: ٥ - ٢ = ٣." },
      { position: 3, title: "الجمع البسيط", text: "لو عندك ١٠ وعايز تزود ١٠، الناتج ٢٠. جمع ١٠ + ١٠ = ٢٠." },
    ],
    ...overrides,
  };
}

function question(overrides: Partial<QuestionRow> = {}): QuestionRow {
  return {
    id: "question-1",
    material_id: "material-1",
    user_id: USER,
    lesson_position: 3,
    lesson_title: "الجمع البسيط",
    position: 1,
    prompt: "١٠ + ١٠ كام؟",
    expected: "٢٠",
    accepted: ["20"],
    passage: "جمع ١٠ + ١٠ = ٢٠.",
    ...overrides,
  };
}

Deno.test("learning.add_material: keeps the lessons he sent and asks the first question from them", async () => {
  const { store, materials, questions } = fakeStore();
  const { ctx } = ctxWith(store, LESSON_ONE_QUESTIONS);

  const result = await runSkill("learning.add_material", { text: MATERIAL_TEXT }, ctx);

  assert(result.ok, result.text);
  assertEquals(materials.length, 1);
  assertEquals(materials[0].lesson_count, 3);
  assertEquals(materials[0].lessons.map((lesson) => lesson.position), [1, 2, 3]);
  assert(materials[0].lessons[0].title.includes("الأعداد"), materials[0].lessons[0].title);
  // The first question is asked in the same reply, and it says which lesson it came from.
  assert(result.text.includes("الدرس 1"), result.text);
  assert(result.text.includes("الأعداد الصحيحة هي إيه؟"), result.text);
  assertEquals(questions.length, 2, "the question about a fact the lesson never stated is dropped");
  assert(!questions.some((row) => row.prompt.includes("الجذر التربيعي")));
});

Deno.test("learning.add_material: refuses a paragraph, and says what it needs instead", async () => {
  const { store } = fakeStore();
  const { ctx } = ctxWith(store);
  const result = await runSkill("learning.add_material", { text: "الجمع معناه الضم." }, ctx);
  assert(!result.ok);
  assertEquals(result.refused, "material_too_short");
  assert(result.text.includes("قصير"));
});

Deno.test("learning.add_material: with no model it keeps the material and says so instead of inventing questions", async () => {
  const { store, materials } = fakeStore();
  const { ctx } = ctxWith(store);
  delete (ctx as { llm?: unknown }).llm;

  const result = await runSkill("learning.add_material", { text: MATERIAL_TEXT }, ctx);

  assert(result.ok);
  assertEquals(materials.length, 1);
  assertEquals(result.refused, "no_questions");
  assert(result.text.includes("حفظت"));
});

Deno.test("learning.answer: «برافو» for the right answer, and the next question in the same reply", async () => {
  const first = question();
  const second = question({ id: "question-2", position: 2, prompt: "الطرح معناه إيه؟", expected: "إننا نشيل عدد من عدد", accepted: [], lesson_position: 2, lesson_title: "الطرح" });
  const { store, answers, sessions } = fakeStore({
    materials: [material()],
    questions: [first, second],
    sessions: [{ material_id: "material-1", user_id: USER, current_question_id: first.id, asked_at: null, streak: 0 }],
  });
  const { ctx, capture } = ctxWith(store);

  // «20» is the right answer to a question whose expected answer is written «٢٠».
  const result = await runSkill("learning.answer", { answer: "20" }, ctx);

  assert(result.ok, result.text);
  assert(result.text.includes("برافو"), result.text);
  assert(result.text.includes("الطرح معناه إيه؟"), result.text);
  assertEquals(capture.calls, 0, "a right answer is judged without a model call");
  assertEquals(answers.length, 1);
  assertEquals(answers[0].verdict, "right");
  assertEquals(answers[0].answer, "20");
  // She is standing on the next question now, so tomorrow starts there.
  assertEquals(sessions[0].current_question_id, second.id);
  assertEquals(sessions[0].streak, 1);
  const data = result.data as { verdict: string; stats: { right: number; remaining: number } };
  assertEquals(data.verdict, "right");
  assertEquals(data.stats.right, 1);
  assertEquals(data.stats.remaining, 1);
});

Deno.test("learning.answer: a wrong answer gets the right one, still moves on, and is remembered", async () => {
  const first = question();
  const second = question({ id: "question-2", position: 2, prompt: "الطرح معناه إيه؟", expected: "إننا نشيل عدد من عدد" });
  const { store, answers, sessions } = fakeStore({
    materials: [material()],
    questions: [first, second],
    sessions: [{ material_id: "material-1", user_id: USER, current_question_id: first.id, asked_at: null, streak: 3 }],
  });
  const { ctx, capture } = ctxWith(store, JSON.stringify({ verdict: "wrong", why: "ده جمع مش طرح" }));

  const result = await runSkill("learning.answer", { answer: "أنا مش فاكر" }, ctx);

  assert(result.ok, result.text);
  assertEquals(capture.calls, 1, "an answer the rules cannot settle is judged by the model, once");
  assert(result.text.includes("الصح"), result.text);
  assert(result.text.includes("ده جمع مش طرح"), result.text);
  assert(result.text.includes("الطرح معناه إيه؟"), result.text);
  assertEquals(answers[0].verdict, "wrong");
  assertEquals(sessions[0].current_question_id, second.id);
  assertEquals(sessions[0].streak, 0, "a wrong answer ends the streak");
});

Deno.test("learning.ask: he comes back and she asks the question he left open, not the first one", async () => {
  const first = question();
  const second = question({ id: "question-2", position: 2, prompt: "الطرح معناه إيه؟", expected: "إننا نشيل عدد من عدد" });
  const { store } = fakeStore({
    materials: [material()],
    questions: [first, second],
    answers: [{ question_id: first.id, material_id: "material-1", user_id: USER, answer: "٢٠", verdict: "right", feedback: "برافو" }],
    sessions: [{ material_id: "material-1", user_id: USER, current_question_id: second.id, asked_at: null, streak: 1 }],
  });
  // A fresh context is a fresh turn the next day: nothing carried over except the rows.
  const { ctx } = ctxWith(store);

  const result = await runSkill("learning.ask", {}, ctx);

  assert(result.ok, result.text);
  assert(result.text.includes("الطرح معناه إيه؟"), result.text);
  assert(!result.text.includes("١٠ + ١٠ كام؟"), result.text);
  const data = result.data as { question: { id: string } };
  assertEquals(data.question.id, second.id);
});

Deno.test("learning.ask: a finished material is closed, not re-opened at question one", async () => {
  const first = question();
  const { store } = fakeStore({
    materials: [material()],
    questions: [first],
    answers: [{ question_id: first.id, material_id: "material-1", user_id: USER, answer: "٢٠", verdict: "right", feedback: "برافو" }],
  });
  const { ctx } = ctxWith(store);

  const result = await runSkill("learning.ask", {}, ctx);

  assert(result.ok, result.text);
  assert(result.text.includes("خلصنا"), result.text);
  const data = result.data as { done: boolean };
  assertEquals(data.done, true);
});

Deno.test("learning.progress: counts what he solved and what is left, and names the lesson he stopped at", async () => {
  const first = question();
  const second = question({ id: "question-2", position: 2, lesson_position: 2, lesson_title: "الطرح", prompt: "الطرح معناه إيه؟", expected: "إننا نشيل عدد من عدد" });
  const { store } = fakeStore({
    materials: [material()],
    questions: [first, second],
    answers: [{ question_id: first.id, material_id: "material-1", user_id: USER, answer: "٢٠", verdict: "right", feedback: "برافو" }],
  });
  const { ctx } = ctxWith(store);

  const result = await runSkill("learning.progress", {}, ctx);

  assert(result.ok, result.text);
  assert(result.text.includes("1 صح من 2"), result.text);
  assert(result.text.includes("فاضل 1"), result.text);
  assert(result.text.includes("الدرس 2"), result.text);
});

Deno.test("learning.answer: no material at all is a sentence, never a made-up question", async () => {
  const { store } = fakeStore();
  const { ctx } = ctxWith(store);
  const result = await runSkill("learning.answer", { answer: "٢٠" }, ctx);
  assert(!result.ok);
  assertEquals(result.refused, "no_material");
  assert(result.text.includes("مفيش مادة"));
});

Deno.test("learning.answer: «٢٠» and «20» are the same answer, and 100 is never 10", () => {
  assertEquals(normaliseAnswer(" ٢٠. "), "20");
  assertEquals(normaliseAnswer("الإجابة: ٢٠"), "الاجابه 20");
  assertEquals(ruleVerdict({ expected: "٢٠", accepted: [] }, "20"), "right");
  assertEquals(ruleVerdict({ expected: "20", accepted: [] }, "٢٠"), "right");
  assertEquals(ruleVerdict({ expected: "الأعداد اللي بنعد بيها", accepted: [] }, "الاعداد اللي بنعد بيها"), "right");
  assertEquals(ruleVerdict({ expected: "10", accepted: [] }, "100"), null);
  assertEquals(ruleVerdict({ expected: "ضم عدد لعدد", accepted: [] }, "مش عارف"), null);
});

Deno.test("learning.add_material: a passage that is not in the lesson is not grounded, so its question is dropped", () => {
  const text = "الطرح معناه إننا نشيل عدد من عدد تاني. مثال على الطرح: ٥ - ٢ = ٣.";
  assert(passageGrounded("الطرح معناه إننا نشيل عدد من عدد تاني.", text));
  assert(!passageGrounded("القسمة هي توزيع عدد على عدد.", text));
  assert(!passageGrounded("قصير", text));
  const kept = acceptQuestions(
    {
      questions: [
        { prompt: "الطرح معناه إيه؟", expected: "نشيل عدد من عدد", accepted: [], passage: "الطرح معناه إننا نشيل عدد من عدد تاني." },
        { prompt: "القسمة معناها إيه؟", expected: "توزيع", accepted: [], passage: "القسمة هي توزيع عدد على عدد." },
      ],
    },
    text,
  );
  assertEquals(kept.length, 1);
  assertEquals(kept[0].prompt, "الطرح معناه إيه؟");
});

Deno.test("learning.add_material: lessons split at the headings he wrote, and into paragraphs when he wrote none", () => {
  const fromHeadings = splitIntoLessons(MATERIAL_TEXT);
  assertEquals(fromHeadings.length, 3);
  assertEquals(fromHeadings[2].position, 3);
  assert(fromHeadings[2].title.includes("الجمع البسيط"), fromHeadings[2].title);
  assert(fromHeadings[2].text.includes("جمع ١٠ + ١٠ = ٢٠"));

  const paragraph = "أ".repeat(900) + "\n\n" + "ب".repeat(900) + "\n\n" + "ج".repeat(900);
  const fromParagraphs = splitIntoLessons(paragraph);
  assert(fromParagraphs.length >= 2, `expected more than one lesson, got ${fromParagraphs.length}`);
  assert(fromParagraphs.every((lesson) => lesson.text.length > 0));
});
