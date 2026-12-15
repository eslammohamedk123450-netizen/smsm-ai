// Courses family. Two things have to hold every time: the lesson a person reads has three real
// columns (word, Egyptian meaning, the Arabizi they would actually type), and the course a skill
// writes is the course the site reads back - same rows, same progress.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";
import type { CourseRow, CourseStore, LessonContent, LessonRow } from "../families/courses.ts";
import { normaliseLevel, normaliseVocabulary } from "../families/courses.ts";

const CURRICULUM = JSON.stringify({
  title: "إنجليزي للسفر",
  lessons: [
    { title: "السلام والتحيات", focus: "تسلم وتسأل عن الحال", grammar_point: "am / is / are" },
    { title: "في المطار", focus: "تسأل عن الجيت", grammar_point: "الأسئلة بـ where" },
    { title: "التاكسي والمواصلات", focus: "تقول رايح فين", grammar_point: "going to" },
    { title: "الفندق", focus: "حجز وتسجيل وصول", grammar_point: "there is / there are" },
    { title: "الأكل والمطعم", focus: "تطلب أكل", grammar_point: "I'd like" },
    { title: "السؤال عن الاتجاهات", focus: "تلاقي طريقك", grammar_point: "حروف الجر" },
    { title: "الفلوس والشراء", focus: "تفاصل وتدفع", grammar_point: "how much" },
    { title: "حاجة طارئة", focus: "تطلب مساعدة", grammar_point: "can / could" },
  ],
});

const LESSON = JSON.stringify({
  title: "السلام والتحيات",
  goal: "تسلم وتسأل عن الحال وترد",
  vocabulary: [
    { word: "hello", meaning: "أهلاً", pronunciation: "هالو" },
    { word: "good morning", meaning: "صباح الخير", pronunciation: "جود مورنينج" },
    { word: "how are you", meaning: "إزيك", pronunciation: "هاو ار يو" },
    { word: "fine", meaning: "تمام", pronunciation: "فاين" },
    { word: "thank you", meaning: "شكراً", pronunciation: "ثانك يو" },
    { word: "please", meaning: "لو سمحت", pronunciation: "بليز" },
    { word: "excuse me", meaning: "لو سمحت لي", pronunciation: "إكسكيوز مي" },
    // Not this column: a Latin transliteration instead of the sound in Arabic letters.
    { word: "sorry", meaning: "آسف", pronunciation: "sori" },
  ],
  grammar: [{ rule: "am / is / are", explain: "بنقول I am، و he is، و they are", example: "I am fine", example_ar: "أنا تمام" }],
  practice: [
    { q: "تقول إيه لما تقابل حد الصبح؟", options: ["good morning", "good night", "goodbye", "please"], answer: "good morning", why: "الصبح بنقول good morning" },
    { q: "إزاي ترد على how are you؟", options: ["I am fine", "thank you", "excuse me", "please"], answer: "I am fine", why: "الرد المعتاد" },
  ],
  study_text: "درس التحيات: hello و good morning و how are you، والرد بـ I am fine، والشكر بـ thank you.",
});

/** An in-memory stand-in for the rows this family owns. No database, no network. */
function fakeStore(seed: { courses?: CourseRow[]; lessons?: LessonRow[] } = {}) {
  const courses: CourseRow[] = seed.courses ? [...seed.courses] : [];
  const lessons: LessonRow[] = seed.lessons ? seed.lessons.map((lesson) => ({ ...lesson })) : [];
  let counter = 0;
  const store: CourseStore & { courses: CourseRow[]; lessons: LessonRow[]; completed: string[] } = {
    courses,
    lessons,
    completed: [],
    async countCourses(userId) { return courses.filter((course) => course.user_id === userId).length; },
    async insertCourse(row) {
      counter += 1;
      const course = { ...row, id: `course-${counter}` } as CourseRow;
      courses.push(course);
      return course;
    },
    async insertLessons(rows) {
      const created = rows.map((row) => {
        counter += 1;
        return { ...row, id: `lesson-${counter}`, content: null, completed_at: null, score: null } as LessonRow;
      });
      lessons.push(...created);
      return created;
    },
    async listCourses(userId) { return courses.filter((course) => course.user_id === userId); },
    async listLessons(courseId, userId) { return lessons.filter((lesson) => lesson.course_id === courseId && lesson.user_id === userId); },
    async saveLessonContent(lessonId, userId, content: LessonContent) {
      const target = lessons.find((lesson) => lesson.id === lessonId && lesson.user_id === userId);
      if (!target) throw new Error("missing");
      target.content = content;
    },
    async completeLesson(lessonId, userId, score) {
      const target = lessons.find((lesson) => lesson.id === lessonId && lesson.user_id === userId);
      if (!target) throw new Error("missing");
      target.completed_at = "2026-12-13T00:00:00Z";
      target.score = score;
      store.completed.push(lessonId);
    },
    async touchCourse(courseId, userId) {
      const target = courses.find((course) => course.id === courseId && course.user_id === userId);
      if (!target) throw new Error("missing");
      target.updated_at = "2026-12-13T00:00:00Z";
    },
  };
  return store;
}

function withStore<T extends { ctx: unknown }>(stub: T, store: CourseStore): T {
  (stub.ctx as { courseStore?: CourseStore }).courseStore = store;
  return stub;
}

const USER = "00000000-0000-0000-0000-000000000001";

Deno.test("course.create: stores the curriculum and the first lesson, and refuses a level it does not know", async () => {
  const stub = withStore(stubCtx(({ index }) => (index === 0 ? CURRICULUM : LESSON)), fakeStore());
  const result = await runSkill("course.create", { language: "الإنجليزية", level: "مبتدئ", goal: "سفر" }, stub.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { course_id: string; lessons: number; level: string };
  assertEquals(data.lessons, 8);
  assertEquals(data.level, "a1");
  const store = (stub.ctx as unknown as { courseStore: ReturnType<typeof fakeStore> }).courseStore;
  assertEquals(store.courses.length, 1);
  assertEquals(store.courses[0].target_language, "الإنجليزية");
  assertEquals(store.courses[0].goal, "سفر");
  assertEquals(store.lessons.map((lesson) => lesson.position), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert(store.lessons[0].content, "the first lesson was not stored");
  assert(result.text.includes("hello | أهلاً | هالو"), result.text);
  assert(result.text.includes("الكلمة | المعنى بالمصري | إزاي تنطقها"), "the three-column table is missing");

  const unknownLevel = withStore(stubCtx(), fakeStore());
  const refused = await runSkill("course.create", { language: "الإنجليزية", level: "كبير", goal: "سفر" }, unknownLevel.ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "no_level");
  assertEquals(unknownLevel.capture.calls, 0);
});

Deno.test("course.create: refuses a new course once the shelf is full", async () => {
  const full = Array.from({ length: 20 }, (_, index) => ({
    id: `c${index}`, user_id: USER, target_language: "الإنجليزية", target_language_name: "الإنجليزية",
    level: "a1" as const, goal: "سفر", title: `كورس ${index}`, curriculum: [],
  }));
  const stub = withStore(stubCtx(CURRICULUM), fakeStore({ courses: full }));
  const result = await runSkill("course.create", { language: "الألماني", level: "a1", goal: "شغل" }, stub.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "too_many_courses");
  assertEquals(stub.capture.calls, 0);
});

Deno.test("course.create: asks twice, then refuses a model that only writes prose", async () => {
  const stub = withStore(stubCtx("تمام، جهزت لك كورس حلو."), fakeStore());
  const result = await runSkill("course.create", { language: "الإنجليزية", level: "a1", goal: "سفر" }, stub.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_curriculum");
  assertEquals(stub.capture.calls, 2, "the second ask is the one that carries the JSON-only instruction");
  assert(stub.capture.systems[1].includes("أعد JSON فقط"), "the retry did not ask for JSON only");
});

Deno.test("course.lesson: continues the next unfinished lesson and keeps only the three real columns", async () => {
  const created = withStore(stubCtx(({ index }) => (index === 0 ? CURRICULUM : LESSON)), fakeStore());
  const made = await runSkill("course.create", { language: "الإنجليزية", level: "a1", goal: "سفر" }, created.ctx);
  const courseId = (made.data as { course_id: string }).course_id;
  const store = (created.ctx as unknown as { courseStore: ReturnType<typeof fakeStore> }).courseStore;
  // Lesson 1 is done, so the next lesson is the one that gets built.
  store.lessons[0].completed_at = "2026-12-13T00:00:00Z";
  store.lessons[1].content = null;

  const next = withStore(stubCtx(LESSON), store);
  const result = await runSkill("course.lesson", { course_id: courseId }, next.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { position: number; vocabulary: Array<{ word: string; pronunciation: string }> };
  assertEquals(data.position, 2);
  assertEquals(data.vocabulary.length, 7, "the row written in Latin letters should not survive");
  assert(!data.vocabulary.some((row) => row.word === "sorry"), "a Latin transliteration reached the lesson");
  assert(result.text.includes("excuse me | لو سمحت لي | إكسكيوز مي"), result.text);

  // A lesson that is already written is not generated again.
  const again = withStore(stubCtx(LESSON), store);
  const second = await runSkill("course.lesson", { course_id: courseId, position: 2 }, again.ctx);
  assertEquals(second.ok, true);
  assertEquals(again.capture.calls, 0);
});

Deno.test("course.lesson: a person with no course is told to make one, not handed an empty lesson", async () => {
  const stub = withStore(stubCtx(LESSON), fakeStore());
  const result = await runSkill("course.lesson", {}, stub.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_course");
  assertEquals(stub.capture.calls, 0);
});

Deno.test("course.progress: counts what is done and names the next lesson", async () => {
  const course: CourseRow = {
    id: "course-1", user_id: USER, target_language: "الإنجليزية", target_language_name: "الإنجليزية",
    level: "a1", goal: "سفر", title: "إنجليزي للسفر", curriculum: [],
  };
  const lessons: LessonRow[] = [1, 2, 3].map((position) => ({
    id: `lesson-${position}`, course_id: "course-1", user_id: USER, position, title: `درس ${position}`,
    focus: null, grammar_point: null, content: null,
    completed_at: position === 1 ? "2026-12-13T00:00:00Z" : null, score: null,
  }));
  const stub = withStore(stubCtx(), fakeStore({ courses: [course], lessons }));
  const result = await runSkill("course.progress", {}, stub.ctx);
  assertEquals(result.ok, true, result.text);
  assert(result.text.includes("خلصت 1 من 3"), result.text);
  assert(result.text.includes("اللي بعده: الدرس 2"), result.text);
  assertEquals(stub.capture.calls, 0, "progress is a read, not a generation");
});

Deno.test("course.finish: marks the current lesson done once and names the next", async () => {
  const course: CourseRow = {
    id: "course-1", user_id: USER, target_language: "الإنجليزية", target_language_name: "الإنجليزية",
    level: "a1", goal: "سفر", title: "إنجليزي للسفر", curriculum: [],
  };
  const lessons: LessonRow[] = [1, 2].map((position) => ({
    id: `lesson-${position}`, course_id: "course-1", user_id: USER, position, title: `درس ${position}`,
    focus: null, grammar_point: null, content: null, completed_at: null, score: null,
  }));
  const store = fakeStore({ courses: [course], lessons });
  const stub = withStore(stubCtx(), store);
  const result = await runSkill("course.finish", { score: 80 }, stub.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { done: number; total: number; next_position: number | null };
  assertEquals(data.done, 1);
  assertEquals(data.total, 2);
  assertEquals(data.next_position, 2);
  assertEquals(store.completed, ["lesson-1"]);

  const twice = withStore(stubCtx(), store);
  await runSkill("course.finish", {}, twice.ctx);
  assertEquals(store.completed.length, 2, "the second finish belongs to the next lesson, not the same one twice");
});

Deno.test("course.create: the level wording people use maps to one level, and anything else is refused", () => {
  assertEquals(normaliseLevel("مبتدئ"), "a1");
  assertEquals(normaliseLevel("A2"), "a2");
  assertEquals(normaliseLevel("متوسط"), "b1");
  assertEquals(normaliseLevel("fluent"), "c2");
  assertEquals(normaliseLevel("خبير جداً"), null);
});

Deno.test("course.lesson: the vocabulary normaliser keeps only a sound written in Arabic letters", () => {
  const rows = normaliseVocabulary([
    { word: "hello", meaning: "أهلاً", pronunciation: "هالو" },
    { word: "sorry", meaning: "آسف", pronunciation: "sorry" },
    { word: "school", meaning: "مدرسة", pronunciation: "سكوول" },
    { word: "please", meaning: "لو سمحت", pronunciation: "بِلِيز" },
    { word: "water", meaning: "مية", arabizi: "watter" },
    { word: "", meaning: "فاضي", pronunciation: "فاضي" },
  ]);
  assertEquals(rows.map((row) => row.word), ["hello", "school"]);
  assertEquals(rows[0].pronunciation, "هالو");
});
