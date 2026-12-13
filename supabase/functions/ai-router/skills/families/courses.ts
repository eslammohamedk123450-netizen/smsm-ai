// Courses family: language courses for an Egyptian speaker, kept in this app's own tables.
//
// The study family (study.summary / flashcards / quiz / explain / plan) stays the teaching engine:
// this family does not teach a second time. It builds the course and the lesson, keeps them, and
// hands the lesson text to study.* when a person asks for cards or a quiz from it. The site reads
// the same rows through its own functions, so progress is one record wherever it is opened.
import { fail, int, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";
import { parseJsonAnswer } from "../lib/llm.ts";

export type CourseLevel = "a1" | "a2" | "b1" | "b2" | "c1" | "c2";

export interface VocabularyRow {
  word: string;
  meaning: string;
  /** The target word written in Arabic letters, the way an Egyptian writes a sound down. */
  pronunciation: string;
}

export interface GrammarRule {
  rule: string;
  explain: string;
  example: string;
  example_ar: string;
}

export interface PracticeItem {
  q: string;
  options: string[];
  answer: string;
  why: string;
}

export interface LessonContent {
  title: string;
  goal: string;
  vocabulary: VocabularyRow[];
  grammar: GrammarRule[];
  practice: PracticeItem[];
  study_text: string;
}

export interface CurriculumLesson {
  position: number;
  title: string;
  focus: string;
  grammar_point: string;
}

export interface CourseRow {
  id: string;
  user_id: string;
  target_language: string;
  target_language_name: string;
  level: CourseLevel;
  goal: string;
  title: string;
  curriculum: CurriculumLesson[];
  created_at?: string;
  updated_at?: string;
}

export interface LessonRow {
  id: string;
  course_id: string;
  user_id: string;
  position: number;
  title: string;
  focus: string | null;
  grammar_point: string | null;
  content: LessonContent | null;
  completed_at: string | null;
  score: number | null;
}

/** A person can keep a shelf of courses, not an unbounded one: every lesson costs a model call. */
export const MAX_COURSES_PER_USER = 20;

/** The teaching language is the point of this feature, so it is stated once and carried by every
 *  prompt the family sends. Egyptian Arabic as people write it, never fusha. */
export const EGYPTIAN_TEACHING_RULE =
  "الشرح كله بالمصري اللي بنقوله في البيت، مش بالفصحى ومش بلهجة تانية: «إزاي»، «عايز»، «مش»، «بتاع»، «خالص». " +
  "عمود المعنى بيتكتب بالمصري، وممنوع تكرر الكلمة الهدف جوه المعنى.";

/** The third column is for a beginner who reads Arabic and cannot read Latin phonetics: the target
 *  word written in Arabic letters, the way an Egyptian writes a sound down to remember it. */
export const PRONUNCIATION_RULE =
  "العمود التالت اسمه «إزاي تنطقها»: تكتب نطق الكلمة الهدف بحروف عربي، زي ما المصري بيكتب النطق لنفسه: " +
  "«How are you?» ← «هاو ار يو»، «good morning» ← «جود مورنينج»، «excuse me» ← «إكسكيوز مي». " +
  "حروف عربي بس من غير تشكيل ومن غير أي حرف لاتيني، وممنوع النقل الصوتي الأكاديمي (زي ğ و ā و ʕ). " +
  "العمود ده عمره ما يبقى تكرار للكلمة ولا للمعنى: هو الصوت اللي بيتقال.";

export const NO_INVENTED_SOURCES =
  "ممنوع تذكر كتاب أو مصدر أو رابط أو شهادة من عندك، وممنوع تخترع كلمة مش موجودة في اللغة.";

const LEVEL_WORDS: Record<string, CourseLevel> = {
  a1: "a1", مبتدئ: "a1", مبتدئة: "a1", beginner: "a1", "من الصفر": "a1", zero: "a1",
  a2: "a2", ابتدائي: "a2", elementary: "a2",
  b1: "b1", متوسط: "b1", intermediate: "b1",
  b2: "b2", "فوق المتوسط": "b2", "upper intermediate": "b2",
  c1: "c1", متقدم: "c1", advanced: "c1",
  c2: "c2", "طلاقة": "c2", fluent: "c2", احترافي: "c2",
};

/** `مبتدئ` / `A1` / `beginner` all mean the same row in the table. Unknown wording is refused
 *  rather than guessed: the level decides what the whole curriculum may assume. */
export function normaliseLevel(value: unknown): CourseLevel | null {
  const key = String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  return LEVEL_WORDS[key] ?? null;
}

/** The pronunciation column is Arabic letters and nothing else: no Latin transliteration, no
 *  diacritics, no phonetic symbols. A row that carries any of those is dropped rather than stored,
 *  because the one thing this column must never become is a second way of writing the word. */
const ARABIC_LETTER = /[\u0600-\u06FF]/;
const LATIN_LETTER = /[A-Za-z]/;
const ARABIC_DIACRITIC = /[\u064B-\u0652\u0670]/;

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Keeps only rows that are a real three-column entry: the word, its Egyptian meaning, and how to
 *  say it written in Arabic letters. A row whose third column is the Latin word, a phonetic
 *  transcription or a diacriticised form is dropped, and a lesson left with too few real rows is
 *  refused rather than stored. */
export function normaliseVocabulary(raw: unknown): VocabularyRow[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: VocabularyRow[] = [];
  for (const entry of rows) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const word = cleanText(row.word, 80);
    const meaning = cleanText(row.meaning, 120);
    // `arabizi` is accepted as an older key so a row written before this rename still lands.
    const pronunciation = cleanText(row.pronunciation ?? row.arabizi, 80).replace(/\s{2,}/g, " ");
    if (!word || !meaning || !pronunciation) continue;
    if (!ARABIC_LETTER.test(pronunciation)) continue;
    if (LATIN_LETTER.test(pronunciation)) continue;
    if (ARABIC_DIACRITIC.test(pronunciation)) continue;
    out.push({ word, meaning, pronunciation });
  }
  return out;
}

export function normaliseGrammar(raw: unknown): GrammarRule[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: GrammarRule[] = [];
  for (const entry of rows) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const rule = cleanText(row.rule, 120);
    const explain = cleanText(row.explain, 600);
    if (!rule || !explain) continue;
    out.push({
      rule,
      explain,
      example: cleanText(row.example, 200),
      example_ar: cleanText(row.example_ar, 200),
    });
  }
  return out;
}

export function normalisePractice(raw: unknown): PracticeItem[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: PracticeItem[] = [];
  for (const entry of rows) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const q = cleanText(row.q, 300);
    const options = (Array.isArray(row.options) ? row.options : []).map((option) => cleanText(option, 160)).filter(Boolean).slice(0, 4);
    if (!q || options.length < 2) continue;
    out.push({
      q,
      options,
      answer: cleanText(row.answer, 160),
      why: cleanText(row.why, 300),
    });
  }
  return out;
}

export function normaliseCurriculum(raw: unknown): { title: string; lessons: CurriculumLesson[] } | null {
  const root = (raw ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(root.lessons) ? root.lessons : [];
  const lessons: CurriculumLesson[] = [];
  for (const entry of rows) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const title = cleanText(row.title, 120);
    if (!title) continue;
    lessons.push({
      position: lessons.length + 1,
      title,
      focus: cleanText(row.focus, 200),
      grammar_point: cleanText(row.grammar_point, 160),
    });
  }
  if (lessons.length < 6 || lessons.length > 14) return null;
  return { title: cleanText(root.title, 160) || lessons[0].title, lessons };
}

/** The lesson as the bot says it: three columns in a table a chat can show, then the rules, then
 *  the practice. The site renders the same fields its own way. */
export function lessonToText(course: CourseRow, lesson: LessonRow, content: LessonContent): string {
  const lines: string[] = [];
  lines.push(`📘 ${course.title} — الدرس ${lesson.position}: ${content.title || lesson.title}`);
  if (content.goal) lines.push(`الهدف: ${content.goal}`);
  if (content.vocabulary.length > 0) {
    lines.push("");
    lines.push("الكلمة | المعنى بالمصري | إزاي تنطقها");
    for (const row of content.vocabulary) lines.push(`${row.word} | ${row.meaning} | ${row.pronunciation}`);
  }
  if (content.grammar.length > 0) {
    lines.push("");
    lines.push("قواعد سريعة:");
    content.grammar.forEach((rule, index) => {
      lines.push(`${index + 1}. ${rule.rule} — ${rule.explain}`);
      if (rule.example) lines.push(`   مثال: ${rule.example}${rule.example_ar ? ` (${rule.example_ar})` : ""}`);
    });
  }
  if (content.practice.length > 0) {
    lines.push("");
    lines.push("جرّب بنفسك:");
    content.practice.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.q}`);
      if (item.options.length > 0) lines.push(`   ${item.options.join(" / ")}`);
      if (item.answer) lines.push(`   الإجابة: ${item.answer}${item.why ? ` — ${item.why}` : ""}`);
    });
  }
  return lines.join("\n");
}

export function progressText(course: CourseRow, lessons: LessonRow[]): string {
  const done = lessons.filter((lesson) => lesson.completed_at).length;
  const next = lessons.find((lesson) => !lesson.completed_at) ?? null;
  const head = `«${course.title}» — خلصت ${done} من ${lessons.length}`;
  if (!next) return `${head}. خلصت الكورس كله، تحب تراجع أي درس؟`;
  return `${head}. اللي بعده: الدرس ${next.position} — ${next.title}`;
}

/**
 * The rows this family reads and writes. Kept behind one interface so a test can prove the whole
 * skill without a database, and so every query in production goes through one place that always
 * scopes by the signed-in account.
 */
export interface CourseStore {
  countCourses(userId: string): Promise<number>;
  insertCourse(row: Omit<CourseRow, "id">): Promise<CourseRow>;
  insertLessons(rows: Array<Pick<LessonRow, "course_id" | "user_id" | "position" | "title" | "focus" | "grammar_point">>): Promise<LessonRow[]>;
  listCourses(userId: string): Promise<CourseRow[]>;
  listLessons(courseId: string, userId: string): Promise<LessonRow[]>;
  saveLessonContent(lessonId: string, userId: string, content: LessonContent): Promise<void>;
  completeLesson(lessonId: string, userId: string, score: number | null): Promise<void>;
  touchCourse(courseId: string, userId: string): Promise<void>;
}

export function supabaseCourseStore(supabase: any): CourseStore {
  const need = <T>(result: { data: T; error: { message?: string } | null }): T => {
    if (result.error) throw new Error("courses_unavailable");
    return result.data;
  };
  return {
    async countCourses(userId) {
      const { count, error } = await supabase
        .from("language_courses").select("id", { count: "exact", head: true }).eq("user_id", userId);
      if (error) throw new Error("courses_unavailable");
      return Number(count ?? 0);
    },
    async insertCourse(row) {
      const data = need(await supabase.from("language_courses").insert(row).select("*").single());
      return data as CourseRow;
    },
    async insertLessons(rows) {
      if (rows.length === 0) return [];
      const data = need(await supabase.from("course_lessons").insert(rows).select("*"));
      return (Array.isArray(data) ? data : []) as LessonRow[];
    },
    async listCourses(userId) {
      const data = need(await supabase
        .from("language_courses").select("*").eq("user_id", userId).order("updated_at", { ascending: false }).limit(50));
      return (Array.isArray(data) ? data : []) as CourseRow[];
    },
    async listLessons(courseId, userId) {
      const data = need(await supabase
        .from("course_lessons").select("*").eq("course_id", courseId).eq("user_id", userId).order("position", { ascending: true }).limit(50));
      return (Array.isArray(data) ? data : []) as LessonRow[];
    },
    async saveLessonContent(lessonId, userId, content) {
      need(await supabase.from("course_lessons").update({ content }).eq("id", lessonId).eq("user_id", userId).select("id"));
    },
    async completeLesson(lessonId, userId, score) {
      need(await supabase
        .from("course_lessons")
        .update({ completed_at: new Date().toISOString(), score })
        .eq("id", lessonId).eq("user_id", userId).select("id"));
    },
    async touchCourse(courseId, userId) {
      need(await supabase
        .from("language_courses").update({ updated_at: new Date().toISOString() })
        .eq("id", courseId).eq("user_id", userId).select("id"));
    },
  };
}

/** The seam a test uses: production always builds the Supabase store from the skill's context. */
function courseStore(ctx: SkillContext): CourseStore {
  const injected = (ctx as unknown as { courseStore?: CourseStore }).courseStore;
  return injected ?? supabaseCourseStore(ctx.supabase);
}

/** One JSON answer, retried once with a colder instruction. A model that answers prose instead of
 *  the object is a known failure of this shape, and the second ask costs less than a dead end. */
async function generateJson<T>(
  ctx: SkillContext,
  system: string,
  user: string,
  accept: (value: unknown) => T | null,
  maxTokens: number,
): Promise<T | null> {
  if (!ctx.llm) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await ctx.llm({
      messages: [
        { role: "system", content: attempt === 0 ? system : `${system}\nأعد JSON فقط، من غير أي كلام قبله أو بعده.` },
        { role: "user", content: user },
      ],
      maxTokens,
      temperature: attempt === 0 ? 0.4 : 0.1,
      json: true,
    });
    const parsed = accept(parseJsonAnswer<unknown>(raw));
    if (parsed) return parsed;
  }
  return null;
}

function curriculumPrompt(languageName: string, level: CourseLevel, goal: string): { system: string; user: string } {
  return {
    system:
      "أنت مدرّس لغات مصري بتجهّز منهج كورس لحد مصري. " +
      `${EGYPTIAN_TEACHING_RULE} ${NO_INVENTED_SOURCES}\n` +
      "أعد JSON فقط بالشكل: {\"title\":\"اسم الكورس بالمصري\",\"lessons\":[{\"title\":\"عنوان الدرس\",\"focus\":\"اللي بيتقنه\",\"grammar_point\":\"نقطة النحو\"}]} " +
      "بعدد من 8 لـ 12 درس، بالترتيب من الأسهل للأصعب، وكل درس بيبني على اللي قبله.",
    user: `اللغة: ${languageName}\nالمستوى: ${level.toUpperCase()}\nالهدف: ${goal}`,
  };
}

function lessonPrompt(course: CourseRow, lesson: LessonRow): { system: string; user: string } {
  return {
    system:
      "أنت مدرّس لغات مصري بتكتب درس واحد جاهز للمذاكرة. " +
      `${EGYPTIAN_TEACHING_RULE}\n${PRONUNCIATION_RULE}\n${NO_INVENTED_SOURCES}\n` +
      "أعد JSON فقط بالشكل: {\"title\":\"عنوان الدرس\",\"goal\":\"في آخر الدرس تقدر تعمل إيه\",\"vocabulary\":[{\"word\":\"الكلمة باللغة الهدف\",\"meaning\":\"معناها بالمصري\",\"pronunciation\":\"نطقها بحروف عربي\"}]," +
      "\"grammar\":[{\"rule\":\"القاعدة في سطر\",\"explain\":\"شرحها بالمصري\",\"example\":\"مثال باللغة الهدف\",\"example_ar\":\"ترجمة المثال بالمصري\"}]," +
      "\"practice\":[{\"q\":\"سؤال\",\"options\":[\"اختيار\",\"اختيار\",\"اختيار\",\"اختيار\"],\"answer\":\"الاختيار الصح\",\"why\":\"ليه\"}]," +
      "\"study_text\":\"نص قصير بالمصري يلخص الدرس عشان يتعمل منه بطاقات مراجعة\"} " +
      "وفي كل صف من جدول الكلمات لازم تكون التلاتة موجودين: الكلمة، معناها بالمصري، ونطقها بحروف عربي. " +
      "بحيث يكون فيه من 10 لـ 14 كلمة، وقاعدتين على الأكثر، و4 تدريبات على الأقل.",
    user:
      `الكورس: ${course.title}\nاللغة: ${course.target_language_name}\nالمستوى: ${course.level.toUpperCase()}\nالهدف: ${course.goal}\n` +
      `الدرس ${lesson.position}: ${lesson.title}\nاللي بيتقنه: ${lesson.focus ?? ""}\nنقطة النحو: ${lesson.grammar_point ?? ""}`,
  };
}

function acceptLesson(value: unknown): LessonContent | null {
  const root = (value ?? {}) as Record<string, unknown>;
  const vocabulary = normaliseVocabulary(root.vocabulary);
  if (vocabulary.length < 6) return null;
  const grammar = normaliseGrammar(root.grammar);
  if (grammar.length < 1) return null;
  const practice = normalisePractice(root.practice);
  if (practice.length < 2) return null;
  return {
    title: cleanText(root.title, 120),
    goal: cleanText(root.goal, 300),
    vocabulary,
    grammar,
    practice,
    study_text: cleanText(root.study_text, 2000),
  };
}

async function buildLesson(ctx: SkillContext, store: CourseStore, course: CourseRow, lesson: LessonRow): Promise<LessonContent | null> {
  if (lesson.content) return lesson.content;
  const prompt = lessonPrompt(course, lesson);
  const content = await generateJson(ctx, prompt.system, prompt.user, acceptLesson, 2200);
  if (!content) return null;
  await store.saveLessonContent(lesson.id, ctx.userId, content);
  return content;
}

async function resolveCourse(store: CourseStore, userId: string, courseId: unknown): Promise<CourseRow | null> {
  const wanted = cleanText(courseId, 60);
  const courses = await store.listCourses(userId);
  if (courses.length === 0) return null;
  if (wanted) return courses.find((course) => course.id === wanted) ?? null;
  for (const course of courses) {
    const lessons = await store.listLessons(course.id, userId);
    if (lessons.some((lesson) => !lesson.completed_at)) return course;
  }
  return courses[0];
}

async function pickLesson(store: CourseStore, userId: string, course: CourseRow, position: unknown): Promise<{ lesson: LessonRow | null; allDone: boolean; lessons: LessonRow[] }> {
  const lessons = await store.listLessons(course.id, userId);
  const wanted = Number(position);
  if (Number.isInteger(wanted) && wanted >= 1) {
    return { lesson: lessons.find((lesson) => lesson.position === wanted) ?? null, allDone: false, lessons };
  }
  const next = lessons.find((lesson) => !lesson.completed_at) ?? null;
  if (next) return { lesson: next, allDone: false, lessons };
  return { lesson: lessons[lessons.length - 1] ?? null, allDone: true, lessons };
}

export const COURSE_SKILLS: SkillSpec[] = [
  {
    id: "course.create",
    title: "كورس لغة جديد",
    family: "courses",
    description:
      "يبني كورس لغة كامل لمستخدم مصري: يختار اللغة والمستوى والهدف، يجهّز المنهج، ويسجل الكورس وأول درس في حسابه. " +
      "استخدمها لما يقول «عايز أتعلم إنجليزي» أو «اعمللي كورس ألماني للمستوى المبتدئ».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      language: str("اللغة اللي عايز يتعلمها، بالعربي زي «الإنجليزية» أو «الألماني»"),
      level: str("المستوى: مبتدئ، متوسط، أو متقدم (أو A1..C2)"),
      goal: str("هدفه من الكورس: سفر، شغل، امتحان، محادثة يومية"),
    },
    required: ["language", "level", "goal"],
    source: "written for this platform: supabase/functions/ai-router/skills/families/courses.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = courseStore(ctx);
      const languageName = cleanText(input.language, 40);
      const level = normaliseLevel(input.level);
      const goal = cleanText(input.goal, 200);
      if (languageName.length < 2) return fail("حدد اللغة اللي عايز تتعلمها الأول.", "no_language");
      if (!level) return fail("حدد المستوى: مبتدئ، متوسط، أو متقدم.", "no_level");
      if (goal.length < 2) return fail("اكتب هدفك من الكورس في سطر واحد.", "no_goal");

      try {
        const existing = await store.countCourses(ctx.userId);
        if (existing >= MAX_COURSES_PER_USER) {
          return fail(`عندك ${MAX_COURSES_PER_USER} كورس بالفعل. اقفل واحد منهم الأول أو كمّل اللي موجود.`, "too_many_courses");
        }
        const prompt = curriculumPrompt(languageName, level, goal);
        const curriculum = await generateJson(ctx, prompt.system, prompt.user, normaliseCurriculum, 1600);
        if (!curriculum) return fail("مش قادر أجهّز المنهج دلوقتي. جرّب تاني بعد شوية.", "no_curriculum");

        const course = await store.insertCourse({
          user_id: ctx.userId,
          target_language: languageName,
          target_language_name: languageName,
          level,
          goal,
          title: curriculum.title,
          curriculum: curriculum.lessons,
        });
        const lessons = await store.insertLessons(curriculum.lessons.map((lesson) => ({
          course_id: course.id,
          user_id: ctx.userId,
          position: lesson.position,
          title: lesson.title,
          focus: lesson.focus,
          grammar_point: lesson.grammar_point,
        })));

        const first = lessons[0] ?? null;
        let content: LessonContent | null = null;
        if (first) {
          try {
            content = await buildLesson(ctx, store, course, first);
          } catch {
            content = null;
          }
        }
        const lines = [`جهزت لك كورس «${course.title}» — ${lessons.length} دروس، مستوى ${level.toUpperCase()}.`];
        lines.push(`الهدف: ${goal}`);
        if (content) lines.push("", lessonToText(course, first as LessonRow, content));
        else if (first) lines.push(`أول درس: ${first.title}. افتحه في صفحة الكورسات وهكتبه لك هناك.`);
        return {
          ok: true,
          text: lines.join("\n"),
          data: {
            course_id: course.id,
            lesson_id: first?.id ?? null,
            lessons: lessons.length,
            level,
            title: course.title,
          },
        };
      } catch {
        return fail("مش قادر أوصل لكورساتك دلوقتي. جرّب تاني.", "courses_unavailable");
      }
    },
  },
  {
    id: "course.lesson",
    title: "الدرس اللي بعده",
    family: "courses",
    description:
      "يجبّر الدرس الجاي في كورس اللغة (أو درس برقمه) بنفس التقدم المحفوظ في الموقع. " +
      "استخدمها لما يقول «كمّل الدرس» أو «هات الدرس الجديد» أو «الدرس التالت».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      course_id: str("معرّف الكورس لو ذكره المستخدم (اختياري)"),
      position: int("رقم الدرس لو طلبه بالتحديد (اختياري)"),
    },
    required: [],
    source: "written for this platform: supabase/functions/ai-router/skills/families/courses.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = courseStore(ctx);
      try {
        const course = await resolveCourse(store, ctx.userId, input.course_id);
        if (!course) return fail("مفيش كورس محفوظ على حسابك. قول لي اللغة والمستوى والهدف وأنا أعملك واحد.", "no_course");
        const picked = await pickLesson(store, ctx.userId, course, input.position);
        if (!picked.lesson) return fail("الدرس ده مش موجود في الكورس.", "no_lesson");
        const content = await buildLesson(ctx, store, course, picked.lesson);
        if (!content) return fail("مش قادر أجهّز الدرس دلوقتي. جرّب تاني بعد شوية.", "no_lesson_content");
        const text = lessonToText(course, picked.lesson, content) + (picked.allDone ? "\n\n(ده آخر درس، وكل الدروس خلصت — ده للمراجعة.)" : "");
        return {
          ok: true,
          text,
          data: {
            course_id: course.id,
            lesson_id: picked.lesson.id,
            position: picked.lesson.position,
            completed: Boolean(picked.lesson.completed_at),
            vocabulary: content.vocabulary,
            grammar: content.grammar,
            practice: content.practice,
            study_text: content.study_text,
          },
        };
      } catch {
        return fail("مش قادر أوصل لكورساتك دلوقتي. جرّب تاني.", "courses_unavailable");
      }
    },
  },
  {
    id: "course.progress",
    title: "تقدمي في الكورسات",
    family: "courses",
    description:
      "يقول المستخدم خلص كام درس في كل كورس، وإيه الدرس اللي بعده. " +
      "استخدمها لما يسأل «وصلت لفين في الكورس» أو «فاضل كام درس».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "written for this platform: supabase/functions/ai-router/skills/families/courses.ts",
    status: "native",
    run: async (_input, ctx): Promise<SkillResult> => {
      const store = courseStore(ctx);
      try {
        const courses = await store.listCourses(ctx.userId);
        if (courses.length === 0) {
          return { ok: true, text: "لسه مفيش كورسات على حسابك. قول لي اللغة والمستوى والهدف وأنا أبدأ.", data: { courses: [] } };
        }
        const summary: Array<Record<string, unknown>> = [];
        const lines: string[] = [];
        for (const course of courses) {
          const lessons = await store.listLessons(course.id, ctx.userId);
          const done = lessons.filter((lesson) => lesson.completed_at).length;
          const next = lessons.find((lesson) => !lesson.completed_at) ?? null;
          summary.push({
            course_id: course.id,
            title: course.title,
            level: course.level,
            done,
            total: lessons.length,
            next_position: next?.position ?? null,
            next_title: next?.title ?? null,
          });
          lines.push(progressText(course, lessons));
        }
        return { ok: true, text: lines.join("\n"), data: { courses: summary } };
      } catch {
        return fail("مش قادر أقرا تقدمك دلوقتي. جرّب تاني.", "courses_unavailable");
      }
    },
  },
  {
    id: "course.finish",
    title: "خلصت درس",
    family: "courses",
    description:
      "يسجل إن المستخدم خلّص درس في كورس (بدرجة لو عنده) ويفتح اللي بعده. " +
      "استخدمها لما يقول «خلصت الدرس» أو «الدرس ده تمام».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      course_id: str("معرّف الكورس (اختياري)"),
      position: int("رقم الدرس اللي خلصه (اختياري، الافتراضي الدرس الحالي)"),
      score: int("درجته في التدريب لو ذكرها (اختياري)"),
    },
    required: [],
    source: "written for this platform: supabase/functions/ai-router/skills/families/courses.ts",
    status: "native",
    run: async (input, ctx): Promise<SkillResult> => {
      const store = courseStore(ctx);
      try {
        const course = await resolveCourse(store, ctx.userId, input.course_id);
        if (!course) return fail("مفيش كورس محفوظ على حسابك.", "no_course");
        const picked = await pickLesson(store, ctx.userId, course, input.position);
        if (!picked.lesson) return fail("الدرس ده مش موجود في الكورس.", "no_lesson");
        const rawScore = Number(input.score);
        const score = Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 100 ? Math.round(rawScore) : null;
        if (!picked.lesson.completed_at) {
          await store.completeLesson(picked.lesson.id, ctx.userId, score);
          await store.touchCourse(course.id, ctx.userId);
        }
        const lessons = await store.listLessons(course.id, ctx.userId);
        const next = lessons.find((lesson) => !lesson.completed_at) ?? null;
        const lines = [progressText(course, lessons)];
        if (next) lines.push(`الدرس اللي بعده جاهز: ${next.title}. قول لي «كمّل» وأنا أجبّره.`);
        return {
          ok: true,
          text: lines.join("\n"),
          data: {
            course_id: course.id,
            lesson_id: picked.lesson.id,
            next_lesson_id: next?.id ?? null,
            next_position: next?.position ?? null,
            done: lessons.filter((lesson) => lesson.completed_at).length,
            total: lessons.length,
          },
        };
      } catch {
        return fail("مش قادر أسجل تقدمك دلوقتي. جرّب تاني.", "courses_unavailable");
      }
    },
  },
];
