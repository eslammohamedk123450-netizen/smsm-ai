import { supabase } from "../../lib/supabase/client";
import { env } from "../../config/env";

/** One course as the list page needs it. Every number here comes from the same rows the bot reads. */
export interface CourseSummary {
  id: string;
  title: string;
  language: string;
  level: string;
  goal: string;
  lessonsTotal: number;
  lessonsDone: number;
  nextPosition: number | null;
  nextTitle: string | null;
  updatedAt: string;
}

export interface VocabularyRow {
  word: string;
  meaning: string;
  /** The target word written in Arabic letters, the way a person writes a sound down. */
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

/** The lesson body. `content` is null until the lesson is opened for the first time. */
export interface LessonContent {
  title: string;
  goal: string;
  vocabulary: VocabularyRow[];
  grammar: GrammarRule[];
  practice: PracticeItem[];
  study_text: string;
}

export interface CourseLesson {
  id: string;
  position: number;
  title: string;
  focus: string | null;
  grammarPoint: string | null;
  content: LessonContent | null;
  completedAt: string | null;
  score: number | null;
}

export interface CourseDetail {
  id: string;
  title: string;
  language: string;
  level: string;
  goal: string;
  lessons: CourseLesson[];
}

/** The levels the form offers. The agent accepts the same three words, so a course made on the
 *  page and one made in the chat are stored at the same level. */
export const LEVEL_CHOICES = [
  { key: "a1", ar: "مبتدئ", en: "Beginner" },
  { key: "b1", ar: "متوسط", en: "Intermediate" },
  { key: "c1", ar: "متقدم", en: "Advanced" },
] as const;

export const LANGUAGE_SUGGESTIONS = ["الإنجليزية", "الألمانية", "الفرنسية", "الإسبانية", "الإيطالية", "التركية"];

export class CourseError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token || env.supabaseAnonKey;
  return { Authorization: `Bearer ${token}`, apikey: env.supabaseAnonKey };
}

function toSummary(row: Record<string, unknown>): CourseSummary {
  return {
    id: String(row.course_id ?? ""),
    title: String(row.title ?? ""),
    language: String(row.target_language_name ?? row.target_language ?? ""),
    level: String(row.level ?? ""),
    goal: String(row.goal ?? ""),
    lessonsTotal: count(row.lessons_total),
    lessonsDone: count(row.lessons_done),
    nextPosition: row.next_position == null ? null : count(row.next_position),
    nextTitle: text(row.next_title),
    updatedAt: String(row.updated_at ?? ""),
  };
}

/** The caller's own courses. The tables stay closed to clients; this function is the only door. */
export async function listCourses(): Promise<CourseSummary[]> {
  const { data, error } = await supabase.rpc("suly_courses_self");
  if (error) throw new CourseError("unavailable", error.message);
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => toSummary(row as Record<string, unknown>));
}

export async function readCourse(courseId: string): Promise<CourseDetail | null> {
  const { data, error } = await supabase.rpc("suly_course_self", { p_course_id: courseId });
  if (error) throw new CourseError("unavailable", error.message);
  const root = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!root || typeof root !== "object") return null;
  const lessons = Array.isArray(root.lessons) ? root.lessons : [];
  return {
    id: String(root.course_id ?? ""),
    title: String(root.title ?? ""),
    language: String(root.target_language_name ?? root.target_language ?? ""),
    level: String(root.level ?? ""),
    goal: String(root.goal ?? ""),
    lessons: lessons.map((entry) => {
      const row = entry as Record<string, unknown>;
      const content = row.content as LessonContent | null;
      return {
        id: String(row.lesson_id ?? ""),
        position: count(row.position),
        title: String(row.title ?? ""),
        focus: text(row.focus),
        grammarPoint: text(row.grammar_point),
        content: content && typeof content === "object" ? content : null,
        completedAt: text(row.completed_at),
        score: row.score == null ? null : count(row.score),
      };
    }),
  };
}

/** One course action on the router: the same skills the chat calls, so there is one curriculum
 *  builder and one progress record rather than a page-only copy of either. */
async function runCourseAction<T>(action: "create" | "lesson" | "progress" | "finish", input: Record<string, unknown>): Promise<{ ok: boolean; text: string; data: T | null; refused: string | null }> {
  const { data, error } = await supabase.functions.invoke("ai-router", {
    body: { course_action: action, course_input: input },
    headers: await authHeaders(),
  });
  if (error) {
    const status = (error as { context?: { status?: number } })?.context?.status;
    if (status === 401) throw new CourseError("session", "انتهت جلسة الدخول. سجّل الدخول تاني.");
    throw new CourseError("unavailable", "مش قادر أوصل للكورسات دلوقتي. جرّب تاني.");
  }
  const payload = (data ?? {}) as { ok?: boolean; text?: string; data?: T; refused?: string | null };
  return {
    ok: payload.ok === true,
    text: typeof payload.text === "string" ? payload.text : "",
    data: (payload.data ?? null) as T | null,
    refused: payload.refused ?? null,
  };
}

export interface CreatedCourse {
  course_id: string;
  lesson_id: string | null;
  lessons: number;
  level: string;
  title: string;
}

/** Builds the curriculum and the first lesson. Two model calls, so the screen shows a waiting state. */
export async function createCourse(input: { language: string; level: string; goal: string }): Promise<CreatedCourse> {
  const result = await runCourseAction<CreatedCourse>("create", input);
  if (!result.ok || !result.data?.course_id) {
    throw new CourseError(result.refused ?? "create_failed", result.text || "مش قادر أجهّز الكورس دلوقتي. جرّب تاني.");
  }
  return result.data;
}

/** Writes the lesson body the first time somebody opens it, then hands back the stored course. */
export async function buildLesson(courseId: string, position: number): Promise<void> {
  const result = await runCourseAction<{ lesson_id: string }>("lesson", { course_id: courseId, position });
  if (!result.ok) throw new CourseError(result.refused ?? "lesson_failed", result.text || "مش قادر أجهّز الدرس دلوقتي. جرّب تاني.");
}

export async function completeLesson(lessonId: string, score?: number): Promise<void> {
  const { error } = await supabase.rpc("suly_course_complete_self", {
    p_lesson_id: lessonId,
    p_score: typeof score === "number" ? score : null,
  });
  if (error) throw new CourseError("unavailable", error.message);
}

export async function deleteCourse(courseId: string): Promise<void> {
  const { error } = await supabase.rpc("suly_course_delete_self", { p_course_id: courseId });
  if (error) throw new CourseError("unavailable", error.message);
}

export function levelLabel(level: string, isArabic: boolean): string {
  const found = LEVEL_CHOICES.find((choice) => choice.key === level.toLowerCase());
  if (found) return isArabic ? found.ar : found.en;
  return level.toUpperCase();
}
