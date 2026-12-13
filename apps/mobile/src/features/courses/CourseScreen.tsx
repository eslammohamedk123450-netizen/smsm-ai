import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { SulyButton } from "../../components/ui/SulyButton";
import { SulyCard } from "../../components/ui/SulyCard";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";
import { humanMessage } from "../../lib/errors/human-message";
import { BiText } from "./bidi-text";
import {
  buildLesson,
  completeLesson,
  levelLabel,
  readCourse,
  type CourseDetail,
  type CourseLesson,
} from "./courses-service";


/**
 * One course and the lesson being read. The lesson body is written the first time it is opened, and
 * the three columns are the point: the word, what it means in Egyptian Arabic, and the Arabizi a
 * person would actually type. Finishing a lesson writes the same progress row the bot reads.
 */
export function CourseScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const courseId = typeof params.id === "string" ? params.id : "";
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"build" | "finish" | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});

  const load = useCallback(async (keepOpen = true) => {
    if (!courseId) { setError(isArabic ? "الكورس مش موجود." : "Course not found."); setLoading(false); return; }
    setError(null);
    try {
      const next = await readCourse(courseId);
      setCourse(next);
      if (next) {
        setOpenLessonId((current) => {
          if (keepOpen && current && next.lessons.some((lesson) => lesson.id === current)) return current;
          const pending = next.lessons.find((lesson) => !lesson.completedAt);
          return (pending ?? next.lessons[0])?.id ?? null;
        });
      }
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "تعذر تحميل الكورس." : "Could not load the course."));
    } finally {
      setLoading(false);
    }
  }, [courseId, isArabic]);

  useEffect(() => { void load(); }, [load]);

  const openLesson: CourseLesson | null = course?.lessons.find((lesson) => lesson.id === openLessonId) ?? null;

  const prepare = async (lesson: CourseLesson) => {
    setBusy("build");
    setError(null);
    try {
      await buildLesson(course!.id, lesson.position);
      await load();
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "مش قادر أجهّز الدرس دلوقتي." : "Could not build the lesson."));
    } finally {
      setBusy(null);
    }
  };

  const finish = async (lesson: CourseLesson) => {
    setBusy("finish");
    setError(null);
    try {
      await completeLesson(lesson.id);
      await load(false);
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "تعذر تسجيل إنك خلصت الدرس." : "Could not record the lesson."));
    } finally {
      setBusy(null);
    }
  };

  const done = course ? course.lessons.filter((lesson) => lesson.completedAt).length : 0;
  const percent = course && course.lessons.length > 0 ? Math.round((done / course.lessons.length) * 100) : 0;
  const content = openLesson?.content ?? null;

  return (
    <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.textPrimary} /></View> : null}

      {error ? (
        <SulyCard style={styles.errorCard}>
          <Ionicons name="alert-circle-outline" size={20} color={colors.error} />
          <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
        </SulyCard>
      ) : null}

      {course ? (
        <>
          <View style={styles.heading}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>{course.title}</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              {course.language} · {levelLabel(course.level, isArabic)} · {course.goal}
            </Text>
          </View>

          <View style={[styles.track, { backgroundColor: colors.surfaceElevated }]}>
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.textPrimary }]} />
          </View>
          <Text style={[styles.progressLine, { color: colors.textSecondary }]}>
            {isArabic ? `خلصت ${done} من ${course.lessons.length} دروس` : `${done} of ${course.lessons.length} lessons done`}
          </Text>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.lessonStrip}>
            {course.lessons.map((lesson) => {
              const active = lesson.id === openLessonId;
              return (
                <Pressable
                  key={lesson.id}
                  accessibilityRole="button"
                  accessibilityLabel={`الدرس ${lesson.position}: ${lesson.title}`}
                  accessibilityState={{ selected: active }}
                  onPress={() => setOpenLessonId(lesson.id)}
                  style={[
                    styles.lessonChip,
                    {
                      backgroundColor: active ? colors.textPrimary : colors.surface,
                      borderColor: active ? colors.textPrimary : colors.divider,
                    },
                  ]}
                >
                  {lesson.completedAt ? (
                    <Ionicons name="checkmark" size={13} color={active ? colors.onPrimary : colors.textPrimary} />
                  ) : null}
                  <Text style={[styles.lessonChipText, { color: active ? colors.onPrimary : colors.textPrimary }]}>
                    {lesson.position}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {openLesson ? (
            <SulyCard style={styles.lessonCard}>
              <View style={styles.lessonHead}>
                <BiText
                  isArabic={isArabic}
                  value={`${isArabic ? `الدرس ${openLesson.position}: ` : `Lesson ${openLesson.position}: `}${content?.title || openLesson.title}`}
                  style={[styles.lessonTitle, { color: colors.textPrimary }]}
                />
                {openLesson.completedAt ? (
                  <View style={[styles.doneBadge, { borderColor: colors.divider }]}>
                    <Ionicons name="checkmark-circle" size={13} color={colors.textPrimary} />
                    <Text style={[styles.doneText, { color: colors.textPrimary }]}>{isArabic ? "خلصته" : "Done"}</Text>
                  </View>
                ) : null}
              </View>

              {content ? (
                <>
                  {content.goal ? (
                    <BiText isArabic={isArabic} value={content.goal} style={[styles.goal, { color: colors.textSecondary }]} />
                  ) : null}

                  <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{isArabic ? "كلمات الدرس" : "Words in this lesson"}</Text>
                  <View style={[styles.table, { borderColor: colors.divider }]}>
                    <View style={[styles.tableHead, { backgroundColor: colors.surfaceElevated }]}>
                      <Text style={[styles.headCell, styles.wordCell, { color: colors.textSecondary }]}>{isArabic ? "الكلمة" : "Word"}</Text>
                      <Text style={[styles.headCell, styles.meaningCell, { color: colors.textSecondary }]}>{isArabic ? "المعنى بالمصري" : "Egyptian meaning"}</Text>
                      <Text style={[styles.headCell, styles.pronunciationCell, { color: colors.textSecondary }]}>{isArabic ? "إزاي تنطقها" : "How to say it"}</Text>
                    </View>
                    {content.vocabulary.map((row, index) => (
                      <View
                        key={`${row.word}-${index}`}
                        style={[styles.tableRow, { borderTopColor: colors.divider, backgroundColor: index % 2 === 0 ? "transparent" : colors.surfaceElevated }]}
                      >
                        <BiText isArabic={isArabic} value={row.word} style={[styles.cell, styles.wordCell, { color: colors.textPrimary }]} />
                        <BiText isArabic={isArabic} value={row.meaning} style={[styles.cell, styles.meaningCell, { color: colors.textPrimary }]} />
                        <BiText isArabic={isArabic} value={row.pronunciation} style={[styles.cell, styles.pronunciationCell, { color: colors.textSecondary }]} />
                      </View>
                    ))}
                  </View>

                  {content.grammar.length > 0 ? (
                    <>
                      <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{isArabic ? "قواعد سريعة" : "Quick grammar"}</Text>
                      {content.grammar.map((rule, index) => (
                        <View key={`${rule.rule}-${index}`} style={[styles.rule, { borderColor: colors.divider }]}>
                          <BiText isArabic={isArabic} value={rule.rule} style={[styles.ruleTitle, { color: colors.textPrimary }]} />
                          <BiText isArabic={isArabic} value={rule.explain} style={[styles.ruleBody, { color: colors.textSecondary }]} />
                          {rule.example ? (
                            <BiText
                              isArabic={isArabic}
                              value={`${rule.example}${rule.example_ar ? ` — ${rule.example_ar}` : ""}`}
                              style={[styles.ruleExample, { color: colors.textMuted }]}
                            />
                          ) : null}
                        </View>
                      ))}
                    </>
                  ) : null}

                  {content.practice.length > 0 ? (
                    <>
                      <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{isArabic ? "جرّب بنفسك" : "Try it"}</Text>
                      {content.practice.map((item, index) => {
                        const chosen = picked[`${openLesson.id}:${index}`];
                        return (
                          <View key={`${item.q}-${index}`} style={[styles.practice, { borderColor: colors.divider }]}>
                            <BiText isArabic={isArabic} value={`${index + 1}. ${item.q}`} style={[styles.practiceQ, { color: colors.textPrimary }]} />
                            <View style={styles.options}>
                              {item.options.map((option) => {
                                const isChosen = chosen === option;
                                const isRight = option === item.answer;
                                const border = !chosen ? colors.inputBorder : isRight ? colors.textPrimary : isChosen ? colors.error : colors.inputBorder;
                                return (
                                  <Pressable
                                    key={option}
                                    accessibilityRole="button"
                                    onPress={() => setPicked((current) => ({ ...current, [`${openLesson.id}:${index}`]: option }))}
                                    style={[styles.option, { borderColor: border, backgroundColor: isChosen ? colors.surfaceElevated : "transparent" }]}
                                  >
                                    <BiText isArabic={isArabic} value={option} style={[styles.optionText, { color: colors.textPrimary }]} />
                                  </Pressable>
                                );
                              })}
                            </View>
                            {chosen ? (
                              <BiText
                                isArabic={isArabic}
                                value={`${chosen === item.answer ? (isArabic ? "صح. " : "Right. ") : (isArabic ? `الإجابة: ${item.answer}. ` : `Answer: ${item.answer}. `)}${item.why}`}
                                style={[styles.answerLine, { color: chosen === item.answer ? colors.textPrimary : colors.error }]}
                              />
                            ) : null}
                          </View>
                        );
                      })}
                    </>
                  ) : null}

                  <View style={styles.actions}>
                    {!openLesson.completedAt ? (
                      <SulyButton
                        label={isArabic ? "خلصت الدرس ده" : "I finished this lesson"}
                        onPress={() => void finish(openLesson)}
                        loading={busy === "finish"}
                      />
                    ) : null}
                    <SulyButton
                      label={isArabic ? "كمّل مع سولينا" : "Continue with Solina"}
                      variant="secondary"
                      onPress={() => router.push("/chat" as never)}
                    />
                  </View>
                </>
              ) : (
                <View style={styles.buildBlock}>
                  <BiText
                    isArabic={isArabic}
                    value={isArabic
                      ? "الدرس ده لسه متكتبش. سولينا بتكتبه أول مرة تفتحه، وبعد كده بيفضل محفوظ في حسابك."
                      : "This lesson is not written yet. Solina writes it the first time you open it, then it stays on your account."}
                    style={[styles.goal, { color: colors.textSecondary }]}
                  />
                  {openLesson.focus ? <BiText isArabic={isArabic} value={openLesson.focus} style={[styles.focus, { color: colors.textPrimary }]} /> : null}
                  <SulyButton label={isArabic ? "جهّز الدرس" : "Write this lesson"} onPress={() => void prepare(openLesson)} loading={busy === "build"} />
                </View>
              )}
            </SulyCard>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const createStyles = (colors: ThemePalette, isArabic: boolean) => StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 18, gap: 10, paddingBottom: 40, maxWidth: 820, width: "100%", alignSelf: "center" },
  center: { paddingVertical: 24, alignItems: "center" },
  errorCard: { flexDirection: "row", alignItems: "center", gap: 8 },
  errorText: { flex: 1, fontSize: 13, lineHeight: 20 },
  heading: { gap: 4 },
  title: { fontSize: 22, fontWeight: "900", textAlign: isArabic ? "right" : "left" },
  subtitle: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  progressLine: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  lessonStrip: { flexDirection: "row", gap: 8, paddingVertical: 6 },
  lessonChip: { minWidth: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 3, paddingHorizontal: 8 },
  lessonChipText: { fontSize: 13, fontWeight: "800" },
  lessonCard: { gap: 12 },
  lessonHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  lessonTitle: { flex: 1, fontSize: 17, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
  doneBadge: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  doneText: { fontSize: 11, fontWeight: "700" },
  goal: { fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  sectionTitle: { fontSize: 14, fontWeight: "800", marginTop: 6, textAlign: isArabic ? "right" : "left" },
  table: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  tableHead: { flexDirection: "row", paddingVertical: 8, paddingHorizontal: 10, gap: 8 },
  headCell: { fontSize: 11, fontWeight: "800" },
  tableRow: { flexDirection: "row", paddingVertical: 9, paddingHorizontal: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, alignItems: "center" },
  cell: { fontSize: 13 },
  wordCell: { flex: 1.1 },
  meaningCell: { flex: 1.2 },
  pronunciationCell: { flex: 1 },
  rule: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
  ruleTitle: { fontSize: 13, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
  ruleBody: { fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  ruleExample: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  practice: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  practiceQ: { fontSize: 13, fontWeight: "700", lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  optionText: { fontSize: 12 },
  answerLine: { fontSize: 12, lineHeight: 19, textAlign: isArabic ? "right" : "left" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "flex-end", marginTop: 6 },
  buildBlock: { gap: 10 },
  focus: { fontSize: 13, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
});
