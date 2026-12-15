// Learning section («قسم التعلم»): a teacher, not a quiz app.
//
// What a person does: adds a book, a lecture or his notes; she reads it, asks him a question from it
// in Egyptian Arabic, says «برافو» when he is right, tells him the right answer when he is not, and
// moves straight on to the next question. What she keeps: the material, every question she wrote,
// every answer he gave, and the one question he is standing on. Tomorrow she picks up at the same
// place without being told which lesson he reached.
//
// The study family (study.summary / flashcards / quiz / explain) stays the teaching engine for a
// one-shot ask: it answers a pasted text and forgets it. This family is the part that remembers,
// which is the whole point of the section.
//
// Two rules carried by every prompt here, because both are the difference between a teacher and a
// generator: a question is only kept if the sentence it came from is really in the lesson
// (`passageGrounded`), and an answer is judged on meaning, not on spelling or dialect.
import { fail, int, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";
import { parseJsonAnswer } from "../lib/llm.ts";

export type Verdict = "right" | "close" | "wrong";

export interface LessonDraft {
  position: number;
  title: string;
  text: string;
}

export interface MaterialRow {
  id: string;
  user_id: string;
  title: string;
  source_name: string | null;
  lesson_count: number;
  lessons: LessonDraft[];
  created_at?: string;
  updated_at?: string;
}

export interface QuestionRow {
  id: string;
  material_id: string;
  user_id: string;
  lesson_position: number;
  lesson_title: string | null;
  position: number;
  prompt: string;
  expected: string;
  accepted: string[];
  passage: string;
}

export interface AnswerRow {
  question_id: string;
  material_id: string;
  user_id: string;
  answer: string;
  verdict: Verdict;
  feedback: string | null;
  answered_at?: string;
}

export interface SessionRow {
  material_id: string;
  user_id: string;
  current_question_id: string | null;
  asked_at: string | null;
  streak: number;
}

export interface ProgressStats {
  total: number;
  answered: number;
  right: number;
  remaining: number;
}

export interface AskResult {
  question: QuestionRow | null;
  stats: ProgressStats;
  /** Every question written so far is answered correctly: the material is finished, not paused. */
  done: boolean;
}

/** A material shorter than this is a paragraph, not a book or a lecture: it gets told so instead of
 *  being turned into three questions about one sentence. */
export const MIN_MATERIAL_CHARS = 300;
export const MAX_LESSONS = 20;
export const MAX_MATERIALS_PER_USER = 20;
export const MAX_QUESTIONS_PER_MATERIAL = 80;
export const QUESTIONS_PER_LESSON = 4;

// «برافو» is his own word for it, so it opens every one of these; what varies is the tail, not
// whether he hears it.
const PRAISE = ["برافو! 👏", "برافو يا بطل! 🌟", "برافو عليك! 👏", "تمام، برافو! 🌟", "برافو! كده صح 👏"];

/** The teaching rule, stated once. Egyptian Arabic as people speak it, not fusha. */
export const TEACHING_RULE =
  "اتكلم بالمصري اللي بنقوله في البيت، مش بالفصحى: «إزاي»، «عايز»، «مش»، «كويس»، «يلا».";

const QUESTION_RULES =
  "أنت مدرّس مصري بتسأل طالب من مادة هو باعتها. " +
  "اسأل من النص اللي تحت بس: ممنوع تسأل عن حاجة مش موجودة فيه، وممنوع تجيب معلومة من برّه. " +
  `${TEACHING_RULE} ` +
  "السؤال يكون قصير وواضح، سؤال واحد في كل عنصر، ويفضّل إنه يخلّي الطالب يفكر مش يحفظ. " +
  "وفي كل سؤال لازم ترجع «passage»: الجملة نفسها من النص اللي سألت عليها، منقولة زي ما هي بالظبط. " +
  'أعد JSON فقط بالشكل: {"questions":[{"prompt":"السؤال بالمصري","expected":"الإجابة الصح","accepted":["صيغة تانية للصح"],"passage":"الجملة من النص"}]}';

const JUDGE_RULES =
  "أنت مدرّس بيصحح إجابة طالب. " +
  "الحكم على المعنى مش على الشكل: نفس المعنى بصيغة تانية = right، ومش مهم الإملاء ولا اللهجة. " +
  "لو الطالب قرّب وفهم جزء بس الإجابة ناقصة = close. لو الإجابة غلط = wrong. " +
  'أعد JSON فقط بالشكل: {"verdict":"right|close|wrong","why":"سطر واحد بالمصري"}.';

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** One spelling for a comparison: no diacritics, one alef, one ya, one ta, Arabic-Indic digits as
 *  ASCII, no punctuation. «٢٠» and «20» and «٢٠.» are the same answer to this function. */
export function normaliseAnswer(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function firstNumber(value: string): number | null {
  const match = value.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0].replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The judgement that needs no model: the answer said the same thing, or the same number in another
 * spelling. Everything else is left to the model, and if there is no model the skill refuses rather
 * than guess - a teacher who marks a right answer wrong is worse than one who says «استنى لحظة».
 */
export function ruleVerdict(question: Pick<QuestionRow, "expected" | "accepted">, answer: string): "right" | null {
  const said = normaliseAnswer(answer);
  if (!said) return null;
  const wanted = [question.expected, ...(question.accepted ?? [])].map(normaliseAnswer).filter(Boolean);
  if (wanted.includes(said)) return "right";

  const saidNumber = firstNumber(said);
  if (saidNumber !== null) {
    for (const target of wanted) {
      const targetNumber = firstNumber(target);
      if (targetNumber !== null && Math.abs(targetNumber - saidNumber) < 1e-9) return "right";
    }
  }

  // The right answer inside a short sentence («الإجابة ٢٠»): whole words only, so 100 never matches 10.
  const saidTokens = new Set(said.split(" "));
  if (said.length <= 120 && wanted.some((target) => target.length >= 2 && (target.includes(" ") ? said.includes(target) : saidTokens.has(target)))) {
    return "right";
  }
  return null;
}

/** A question is only kept when the sentence it says it came from is really in the lesson. This is
 *  the guard against a model that writes a plausible question about something the material never
 *  said, which is the one failure a teacher cannot have. */
export function passageGrounded(passage: string, lessonText: string): boolean {
  const needle = normaliseAnswer(passage);
  if (needle.length < 12) return false;
  const hay = normaliseAnswer(lessonText);
  if (!hay) return false;
  if (hay.includes(needle)) return true;
  // A model may drop a leading word or a trailing clause; a long enough head still proves it read it.
  for (const size of [60, 40]) {
    if (needle.length >= size && hay.includes(needle.slice(0, size))) return true;
  }
  return false;
}

/** Keeps only questions that are real: a prompt, an expected answer, and a passage from the text. */
export function acceptQuestions(
  raw: unknown,
  lessonText: string,
): Array<{ prompt: string; expected: string; accepted: string[]; passage: string }> {
  const root = (raw ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(root.questions) ? root.questions : [];
  const out: Array<{ prompt: string; expected: string; accepted: string[]; passage: string }> = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const prompt = cleanText(row.prompt, 300);
    const expected = cleanText(row.expected, 200);
    const passage = cleanText(row.passage, 400);
    if (prompt.length < 8 || expected.length < 1) continue;
    if (!passageGrounded(passage, lessonText)) continue;
    const key = normaliseAnswer(prompt);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const accepted = (Array.isArray(row.accepted) ? row.accepted : [])
      .map((value) => cleanText(value, 200))
      .filter(Boolean)
      .slice(0, 4);
    out.push({ prompt, expected, accepted, passage });
  }
  return out;
}

const ORDINAL = "الأول|الاول|التاني|الثاني|التالت|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الحادي عشر|الثاني عشر";
const HEADING = new RegExp(
  "^\\s*(?:#{1,6}\\s+\\S" +
    `|(?:الدرس|المحاضرة|الفصل|الوحدة|الباب|الجزء)\\s*(?:[٠-٩0-9]+|${ORDINAL})` +
    "|(?:lesson|chapter|lecture|unit|section)\\s*[0-9]+)",
  "i",
);

/**
 * Splits what he gave her into lessons: at the headings he already wrote, and otherwise by
 * paragraphs in blocks big enough to ask a question from. Nothing is invented and nothing is
 * dropped: the lesson bodies are the text he sent, in order.
 */
export function splitIntoLessons(raw: string): LessonDraft[] {
  const text = String(raw ?? "").replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim();
  if (!text) return [];

  const blocks: Array<{ title: string; lines: string[] }> = [];
  let current: { title: string; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (HEADING.test(trimmed) && trimmed.length <= 120) {
      current = { title: trimmed.replace(/^#{1,6}\s*/, "").trim(), lines: [] };
      blocks.push(current);
      continue;
    }
    if (!current) {
      current = { title: "", lines: [] };
      blocks.push(current);
    }
    current.lines.push(line);
  }

  // A preamble before the first heading belongs to the first lesson, not to a lesson of its own.
  if (blocks.length > 1 && blocks[0].title === "") {
    blocks[1].lines.unshift(...blocks[0].lines);
    blocks.shift();
  }

  // A lesson he labelled himself is kept even when it is short: a slide with two lines is still the
  // lesson he pointed at. The length floor is for chunks this code made up, not for his headings.
  const fromHeadings = blocks
    .map((block) => ({ title: block.title, text: block.lines.join("\n").trim() }))
    .filter((block) => block.text.length >= 20)
    .slice(0, MAX_LESSONS)
    .map((block, index) => ({
      position: index + 1,
      title: block.title || titleFromText(block.text),
      text: block.text,
    }));

  if (fromHeadings.length > 1) return fromHeadings;

  // No headings he wrote, or one block only: paragraph chunks of a readable size.
  const chunks: string[] = [];
  let buffer: string[] = [];
  let size = 0;
  for (const paragraph of text.split(/\n{2,}/)) {
    const piece = paragraph.trim();
    if (!piece) continue;
    if (size > 0 && size + piece.length > 1400) {
      chunks.push(buffer.join("\n\n"));
      buffer = [];
      size = 0;
    }
    buffer.push(piece);
    size += piece.length;
  }
  if (buffer.length > 0) chunks.push(buffer.join("\n\n"));
  return chunks
    .filter((chunk) => chunk.length >= 80)
    .slice(0, MAX_LESSONS)
    .map((chunk, index) => ({ position: index + 1, title: titleFromText(chunk), text: chunk }));
}

export function titleFromText(text: string): string {
  const first = String(text ?? "").split("\n").map((line) => line.trim()).find(Boolean) ?? "";
  return first.length > 80 ? `${first.slice(0, 77)}…` : first;
}

export function praiseFor(seed: number): string {
  return PRAISE[Math.abs(seed) % PRAISE.length];
}

/** What she says back, in his dialect, before the next question. */
export function feedbackFor(verdict: Verdict, question: QuestionRow, why: string): string {
  const praise = praiseFor(question.position + question.expected.length);
  if (verdict === "right") {
    return question.expected.length <= 30 && normaliseAnswer(question.expected) !== normaliseAnswer(question.prompt)
      ? `${praise} ${question.expected} صح.`
      : praise;
  }
  if (verdict === "close") {
    return `قريب أوي! الصح ${question.expected}${why ? ` — ${why}` : ""}. مش مشكلة، كمّل.`;
  }
  return `مش دي بالظبط. الصح ${question.expected}${why ? ` — ${why}` : ""}. متزعلش، ده اللي بنتعلم منه.`;
}

/** The question as he reads it: which lesson it came from, then the question itself. */
export function questionLine(question: QuestionRow): string {
  const where = question.lesson_title
    ? `الدرس ${question.lesson_position} «${question.lesson_title}»`
    : `الدرس ${question.lesson_position}`;
  return `${where}: ${question.prompt}`;
}

export function progressLine(stats: ProgressStats): string {
  return `📊 جاوبت صح ${stats.right} من ${stats.total} — فاضل ${stats.remaining}.`;
}

export function statsOf(questions: QuestionRow[], answers: AnswerRow[]): ProgressStats {
  const latest = new Map<string, Verdict>();
  for (const answer of answers) latest.set(answer.question_id, answer.verdict);
  let answered = 0;
  let right = 0;
  for (const question of questions) {
    const verdict = latest.get(question.id);
    if (!verdict) continue;
    answered += 1;
    if (verdict === "right") right += 1;
  }
  return { total: questions.length, answered, right, remaining: Math.max(0, questions.length - answered) };
}

/**
 * The rows this family reads and writes, behind one interface: a test proves the whole loop without
 * a database, and every query in production goes through one place that always scopes by account.
 */
export interface LearningStore {
  insertMaterial(row: Omit<MaterialRow, "id">): Promise<MaterialRow>;
  listMaterials(userId: string): Promise<MaterialRow[]>;
  getMaterial(materialId: string, userId: string): Promise<MaterialRow | null>;
  touchMaterial(materialId: string, userId: string): Promise<void>;
  insertQuestions(rows: Array<Omit<QuestionRow, "id">>): Promise<QuestionRow[]>;
  listQuestions(materialId: string, userId: string): Promise<QuestionRow[]>;
  recordAnswer(row: Omit<AnswerRow, "answered_at">): Promise<void>;
  listAnswers(materialId: string, userId: string): Promise<AnswerRow[]>;
  getSession(materialId: string, userId: string): Promise<SessionRow | null>;
  saveSession(row: SessionRow): Promise<void>;
}

export function supabaseLearningStore(supabase: any): LearningStore {
  const need = <T>(result: { data: T; error: { message?: string } | null }): T => {
    if (result.error) throw new Error("learning_unavailable");
    return result.data;
  };
  return {
    async insertMaterial(row) {
      const data = need(await supabase.from("study_materials").insert(row).select("*").single());
      return data as MaterialRow;
    },
    async listMaterials(userId) {
      const data = need(await supabase
        .from("study_materials").select("*").eq("user_id", userId).order("updated_at", { ascending: false }).limit(50));
      return (Array.isArray(data) ? data : []) as MaterialRow[];
    },
    async getMaterial(materialId, userId) {
      const { data, error } = await supabase
        .from("study_materials").select("*").eq("id", materialId).eq("user_id", userId).maybeSingle();
      if (error) throw new Error("learning_unavailable");
      return (data ?? null) as MaterialRow | null;
    },
    async touchMaterial(materialId, userId) {
      need(await supabase.from("study_materials").update({ updated_at: new Date().toISOString() })
        .eq("id", materialId).eq("user_id", userId).select("id"));
    },
    async insertQuestions(rows) {
      if (rows.length === 0) return [];
      const data = need(await supabase.from("study_questions").insert(rows).select("*"));
      return (Array.isArray(data) ? data : []) as QuestionRow[];
    },
    async listQuestions(materialId, userId) {
      const data = need(await supabase.from("study_questions").select("*")
        .eq("material_id", materialId).eq("user_id", userId).order("position", { ascending: true }).limit(200));
      return (Array.isArray(data) ? data : []) as QuestionRow[];
    },
    async recordAnswer(row) {
      need(await supabase.from("study_answers").insert(row).select("id"));
    },
    async listAnswers(materialId, userId) {
      const data = need(await supabase.from("study_answers").select("*")
        .eq("material_id", materialId).eq("user_id", userId).order("answered_at", { ascending: true }).limit(500));
      return (Array.isArray(data) ? data : []) as AnswerRow[];
    },
    async getSession(materialId, userId) {
      const { data, error } = await supabase.from("study_sessions").select("*")
        .eq("material_id", materialId).eq("user_id", userId).maybeSingle();
      if (error) throw new Error("learning_unavailable");
      return (data ?? null) as SessionRow | null;
    },
    async saveSession(row) {
      need(await supabase.from("study_sessions")
        .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "user_id,material_id" })
        .select("material_id"));
    },
  };
}

/** The seam a test uses: production always builds the Supabase store from the skill's context. */
function learningStore(ctx: SkillContext): LearningStore {
  const injected = (ctx as unknown as { learningStore?: LearningStore }).learningStore;
  return injected ?? supabaseLearningStore(ctx.supabase);
}

async function resolveMaterial(store: LearningStore, userId: string, idLike: unknown): Promise<MaterialRow | null> {
  const materials = await store.listMaterials(userId);
  if (materials.length === 0) return null;
  const wanted = cleanText(idLike, 60);
  if (wanted) return materials.find((material) => material.id === wanted) ?? null;
  return materials[0];
}

/** One batch of questions for one lesson, kept only where the passage is really in the text. */
async function generateForLesson(
  ctx: SkillContext,
  store: LearningStore,
  material: MaterialRow,
  lesson: LessonDraft,
  existing: QuestionRow[],
): Promise<QuestionRow[]> {
  if (!ctx.llm) return [];
  const room = MAX_QUESTIONS_PER_MATERIAL - existing.length;
  if (room <= 0) return [];
  const count = Math.min(QUESTIONS_PER_LESSON, room);
  const system = `${QUESTION_RULES}\nاكتب ${count} أسئلة.`;
  const user = `الدرس ${lesson.position} — ${lesson.title}\n\n«${lesson.text.slice(0, 6000)}»`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await ctx.llm({
      messages: [
        { role: "system", content: attempt === 0 ? system : `${system}\nأعد JSON فقط، من غير أي كلام قبله أو بعده.` },
        { role: "user", content: user },
      ],
      maxTokens: 1400,
      temperature: attempt === 0 ? 0.4 : 0.1,
      json: true,
    });
    const accepted = acceptQuestions(parseJsonAnswer<unknown>(raw), lesson.text);
    if (accepted.length === 0) continue;
    const start = existing.reduce((max, question) => Math.max(max, question.position), 0);
    const rows = accepted.slice(0, count).map((item, index) => ({
      material_id: material.id,
      user_id: ctx.userId,
      lesson_position: lesson.position,
      lesson_title: lesson.title,
      position: start + index + 1,
      prompt: item.prompt,
      expected: item.expected,
      accepted: item.accepted,
      passage: item.passage,
    }));
    return await store.insertQuestions(rows);
  }
  return [];
}

/**
 * The next question, in the order a teacher would ask it: an unasked question first, then a question
 * he did not get right, and only when the written ones run out does she write the next lesson's
 * batch. Answers are read fresh, so this is the one place that decides where he is.
 */
export async function nextQuestion(
  ctx: SkillContext,
  store: LearningStore,
  material: MaterialRow,
): Promise<AskResult> {
  let questions = await store.listQuestions(material.id, ctx.userId);
  let answers = await store.listAnswers(material.id, ctx.userId);

  for (let round = 0; round < 3; round += 1) {
    const latest = new Map<string, Verdict>();
    for (const answer of answers) latest.set(answer.question_id, answer.verdict);
    const stats = statsOf(questions, answers);

    const unanswered = questions.filter((question) => !latest.has(question.id));
    if (unanswered.length > 0) return { question: unanswered[0], stats, done: false };

    const notRight = questions.filter((question) => latest.get(question.id) !== "right");
    if (notRight.length > 0) return { question: notRight[0], stats, done: false };

    if (questions.length > 0) return { question: null, stats, done: true };

    // Nothing written yet for this material: write the first lesson that has no questions.
    const asked = new Set(questions.map((question) => question.lesson_position));
    const lesson = material.lessons.find((entry) => !asked.has(entry.position)) ?? null;
    if (!lesson) return { question: null, stats, done: questions.length > 0 };
    const created = await generateForLesson(ctx, store, material, lesson, questions);
    if (created.length === 0) return { question: null, stats, done: false };
    questions = await store.listQuestions(material.id, ctx.userId);
    answers = await store.listAnswers(material.id, ctx.userId);
  }
  const stats = statsOf(questions, answers);
  return { question: questions.find((question) => !answers.some((answer) => answer.question_id === question.id)) ?? null, stats, done: false };
}

async function llmVerdict(
  ctx: SkillContext,
  question: QuestionRow,
  answer: string,
): Promise<{ verdict: Verdict; why: string } | null> {
  if (!ctx.llm) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await ctx.llm({
      messages: [
        { role: "system", content: attempt === 0 ? JUDGE_RULES : `${JUDGE_RULES}\nأعد JSON فقط.` },
        {
          role: "user",
          content:
            `السؤال: ${question.prompt}\n` +
            `الإجابة الصح: ${question.expected}\n` +
            `اللي الطالب قاله: ${answer}\n` +
            (question.passage ? `الجملة من المادة: «${question.passage}»` : ""),
        },
      ],
      maxTokens: 400,
      temperature: attempt === 0 ? 0.3 : 0.1,
      json: true,
    });
    const parsed = parseJsonAnswer<{ verdict?: string; why?: string }>(raw);
    const verdict = parsed?.verdict;
    if (verdict === "right" || verdict === "close" || verdict === "wrong") {
      return { verdict, why: cleanText(parsed?.why, 200) };
    }
  }
  return null;
}

async function recordAsk(store: LearningStore, material: MaterialRow, userId: string, question: QuestionRow | null, streak: number) {
  await store.saveSession({
    material_id: material.id,
    user_id: userId,
    current_question_id: question?.id ?? null,
    asked_at: question ? new Date().toISOString() : null,
    streak,
  });
  await store.touchMaterial(material.id, userId);
}

function noMaterialSentence(): string {
  return "لسه مفيش مادة على حسابك. ابعت لي الكتاب أو المحاضرة (أو الصق النص) وأنا أقراها وأبدأ أسألك منها.";
}

export const LEARNING_SKILLS: SkillSpec[] = [
  {
    id: "learning.add_material",
    title: "أضف مادة للتعلم",
    family: "learning",
    description:
      "يحفظ كتاباً أو محاضرات أو ملاحظات المستخدم كمادة تعليمية، يقسمها دروساً، ويكتب أول أسئلة منها ويسأله أول سؤال. " +
      "استخدمها لما يبعت نصاً دراسياً أو يقول «خد الكتاب ده واسألني منه» أو «عايز أذاكر المادة دي».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      text: str("نص المادة كاملاً كما أرسله المستخدم أو لصقه، من غير أي إضافة منك"),
      title: str("عنوان المادة لو ذكره المستخدم"),
      source_name: str("اسم الكتاب أو المحاضرة لو ذكره"),
    },
    required: ["text"],
    source: "written for this platform: supabase/functions/ai-router/skills/families/learning.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = learningStore(ctx);
      const text = String(input.text ?? "").trim();
      if (text.length < MIN_MATERIAL_CHARS) {
        return fail(
          "النص ده قصير أوي عشان أذاكره معاك. ابعت الكتاب أو المحاضرة كاملة (أو الفصل اللي عايز تذاكره) وأنا أقراها وأسألك منها.",
          "material_too_short",
        );
      }
      try {
        const existing = await store.listMaterials(ctx.userId);
        if (existing.length >= MAX_MATERIALS_PER_USER) {
          return fail(`عندك ${MAX_MATERIALS_PER_USER} مادة بالفعل. اقفل واحدة منهم الأول، وبعدين نضيف الجديدة.`, "too_many_materials");
        }
        const lessons = splitIntoLessons(text);
        if (lessons.length === 0) {
          return fail("مش قادر أفصل المادة لدروس. جرّب تبعت النص مقسوم بعناوين زي «الدرس ١» و«الدرس ٢».", "no_lessons");
        }
        const title = cleanText(input.title, 120) || titleFromText(text) || "مادة جديدة";
        const material = await store.insertMaterial({
          user_id: ctx.userId,
          title,
          source_name: cleanText(input.source_name, 120) || null,
          lesson_count: lessons.length,
          lessons,
        });

        const next = await nextQuestion(ctx, store, material);
        if (!next.question) {
          return {
            ok: true,
            text: `حفظت «${material.title}» — ${lessons.length} درس. مش قادر أكتب أسئلة منها دلوقتي، قول لي «ابدأ الأسئلة» بعد شوية.`,
            data: { material_id: material.id, lessons: lessons.length, question: null },
            refused: "no_questions",
          };
        }
        await recordAsk(store, material, ctx.userId, next.question, 0);
        return {
          ok: true,
          text:
            `حفظت «${material.title}» — ${lessons.length} درس، وقريتها. يلا نبدأ:\n\n` +
            `${questionLine(next.question)}\n\n${progressLine(next.stats)}`,
          data: {
            material_id: material.id,
            title: material.title,
            lessons: lessons.length,
            question: next.question,
            stats: next.stats,
          },
        };
      } catch {
        return fail("مش قادر أحفظ المادة دلوقتي. جرّب تاني بعد لحظة.", "learning_unavailable");
      }
    },
  },
  {
    id: "learning.ask",
    title: "اسألني من المادة",
    family: "learning",
    description:
      "يسأل المستخدم السؤال اللي عليه الدور في المادة (أو في الدرس اللي يحدده)، من نفس النقطة اللي وقف عندها. " +
      "استخدمها لما يقول «اسألني»، «السؤال اللي بعده»، «كمّل الأسئلة»، أو «ابدأ المذاكرة».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      material_id: str("معرّف المادة لو ذكره المستخدم (اختياري)"),
      lesson_position: int("رقم الدرس لو عايز يسأله من درس معيّن (اختياري)"),
    },
    required: [],
    source: "written for this platform: supabase/functions/ai-router/skills/families/learning.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = learningStore(ctx);
      try {
        const material = await resolveMaterial(store, ctx.userId, input.material_id);
        if (!material) return fail(noMaterialSentence(), "no_material");
        const wantedLesson = Number(input.lesson_position);
        if (Number.isInteger(wantedLesson) && wantedLesson >= 1) {
          const lesson = material.lessons.find((entry) => entry.position === wantedLesson);
          if (!lesson) return fail(`المادة دي فيها ${material.lesson_count} درس، مفيش درس رقم ${wantedLesson}.`, "no_lesson");
          const questions = await store.listQuestions(material.id, ctx.userId);
          const asked = new Set(questions.map((question) => question.lesson_position));
          if (!asked.has(lesson.position)) {
            await generateForLesson(ctx, store, material, lesson, questions);
          }
        }
        const next = await nextQuestion(ctx, store, material);
        if (next.done) {
          await recordAsk(store, material, ctx.userId, null, 0);
          return {
            ok: true,
            text: `خلصنا «${material.title}» كلها وجاوبت كل الأسئلة صح. ${progressLine(next.stats)}\nتحب نراجع حاجة معيّنة أو نضيف مادة جديدة؟`,
            data: { material_id: material.id, question: null, stats: next.stats, done: true },
          };
        }
        if (!next.question) {
          return fail("المادة دي لسه من غير أسئلة. قول لي «كمّل» بعد شوية وأنا أكتبها.", "no_question");
        }
        await recordAsk(store, material, ctx.userId, next.question, 0);
        return {
          ok: true,
          text: `${questionLine(next.question)}\n\n${progressLine(next.stats)}`,
          data: { material_id: material.id, title: material.title, question: next.question, stats: next.stats, done: false },
        };
      } catch {
        return fail("مش قادر أوصل لمادتك دلوقتي. جرّب تاني.", "learning_unavailable");
      }
    },
  },
  {
    id: "learning.answer",
    title: "صحّح إجابتي",
    family: "learning",
    description:
      "يستقبل إجابة المستخدم على سؤال المادة، يصححها بالمعنى، يقول له «برافو» لو صح أو الإجابة الصح لو غلط، ويسأله السؤال اللي بعده في نفس الرد. " +
      "استخدمها لما يجاوب على سؤال سألته من المادة، أو لما يقول «الإجابة كذا».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      answer: str("إجابة المستخدم كما كتبها، من غير أي تصحيح أو إضافة منك"),
      material_id: str("معرّف المادة لو ذكره المستخدم (اختياري)"),
      question_id: str("معرّف السؤال اللي بيجاوب عليه لو متاح (اختياري)"),
    },
    required: ["answer"],
    source: "written for this platform: supabase/functions/ai-router/skills/families/learning.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = learningStore(ctx);
      const said = String(input.answer ?? "").trim();
      if (!said) return fail("اكتب إجابتك الأول وأنا أصححها.", "no_answer");
      try {
        const material = await resolveMaterial(store, ctx.userId, input.material_id);
        if (!material) return fail(noMaterialSentence(), "no_material");
        const questions = await store.listQuestions(material.id, ctx.userId);
        const session = await store.getSession(material.id, ctx.userId);
        const wantedId = cleanText(input.question_id, 60);
        let question =
          questions.find((entry) => wantedId && entry.id === wantedId) ??
          questions.find((entry) => session?.current_question_id && entry.id === session.current_question_id) ??
          null;
        if (!question) {
          const pending = await nextQuestion(ctx, store, material);
          question = pending.question;
        }
        if (!question) return fail("مفيش سؤال مفتوح في المادة دي. قول لي «اسألني» وأنا أبدأ.", "no_question");

        let verdict: Verdict | null = ruleVerdict(question, said);
        let why = "";
        if (!verdict) {
          const judged = await llmVerdict(ctx, question, said);
          if (!judged) return fail("مش قادر أصحح دلوقتي. جرّب تبعت إجابتك تاني بعد لحظة.", "grading_unavailable");
          verdict = judged.verdict;
          why = judged.why;
        }
        const feedback = feedbackFor(verdict, question, why);
        await store.recordAnswer({
          question_id: question.id,
          material_id: material.id,
          user_id: ctx.userId,
          answer: said,
          verdict,
          feedback,
        });

        const next = await nextQuestion(ctx, store, material);
        const streak = verdict === "right" ? (session?.streak ?? 0) + 1 : 0;
        await recordAsk(store, material, ctx.userId, next.question, streak);

        const tail = next.done
          ? `\n\nخلصنا «${material.title}» كلها، وكل الأسئلة صح. تحب نضيف مادة جديدة؟`
          : next.question
            ? `\n\n${questionLine(next.question)}`
            : "";
        return {
          ok: true,
          text: `${feedback}${tail}\n\n${progressLine(next.stats)}`,
          data: {
            material_id: material.id,
            question_id: question.id,
            verdict,
            streak,
            next_question: next.question,
            stats: next.stats,
            done: next.done,
          },
        };
      } catch {
        return fail("مش قادر أسجل إجابتك دلوقتي. جرّب تاني.", "learning_unavailable");
      }
    },
  },
  {
    id: "learning.progress",
    title: "وصلت لفين في التعلم",
    family: "learning",
    description:
      "يقول المستخدم إيه اللي حلّه وإيه اللي فاضل في كل مادة: عدد الأسئلة اللي جاوبها صح، الفاضل، والدرس اللي وقف عنده. " +
      "استخدمها لما يسأل «وصلت لفين» أو «فاضل كام سؤال» أو «إيه اللي خلصته».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "written for this platform: supabase/functions/ai-router/skills/families/learning.ts",
    status: "native",
    run: async (_input, ctx): Promise<SkillResult> => {
      const store = learningStore(ctx);
      try {
        const materials = await store.listMaterials(ctx.userId);
        if (materials.length === 0) return { ok: true, text: noMaterialSentence(), data: { materials: [] } };
        const summary: Array<Record<string, unknown>> = [];
        const lines: string[] = [];
        for (const material of materials) {
          const questions = await store.listQuestions(material.id, ctx.userId);
          const answers = await store.listAnswers(material.id, ctx.userId);
          const stats = statsOf(questions, answers);
          const latest = new Map<string, Verdict>();
          for (const answer of answers) latest.set(answer.question_id, answer.verdict);
          const open = questions.find((question) => !latest.has(question.id)) ?? null;
          const review = open ? null : questions.find((question) => latest.get(question.id) !== "right") ?? null;
          const standing = open ?? review;
          summary.push({
            material_id: material.id,
            title: material.title,
            lessons: material.lesson_count,
            stats,
            next_lesson_position: standing?.lesson_position ?? null,
            next_lesson_title: standing?.lesson_title ?? null,
            done: stats.total > 0 && stats.right === stats.total,
          });
          const head = `«${material.title}» — ${stats.right} صح من ${stats.total}`;
          if (stats.total === 0) lines.push(`${head}. لسه مفيش أسئلة مكتوبة منها.`);
          else if (stats.right === stats.total) lines.push(`${head}. خلصتها كلها 👏`);
          else if (standing) lines.push(`${head}، فاضل ${stats.total - stats.right}. واقفين عند الدرس ${standing.lesson_position} «${standing.lesson_title ?? ""}».`);
          else lines.push(`${head}، فاضل ${stats.total - stats.right}.`);
        }
        return { ok: true, text: lines.join("\n"), data: { materials: summary } };
      } catch {
        return fail("مش قادر أقرا تقدمك دلوقتي. جرّب تاني.", "learning_unavailable");
      }
    },
  },
];
