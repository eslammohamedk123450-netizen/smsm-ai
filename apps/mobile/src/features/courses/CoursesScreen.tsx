import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { SulyButton } from "../../components/ui/SulyButton";
import { SulyCard } from "../../components/ui/SulyCard";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";
import { humanMessage } from "../../lib/errors/human-message";
import { BiText } from "./bidi-text";
import {
  createCourse,
  deleteCourse,
  LANGUAGE_SUGGESTIONS,
  LEVEL_CHOICES,
  levelLabel,
  listCourses,
  type CourseSummary,
} from "./courses-service";

/**
 * كورسات اللغات: the shelf. A course is picked by language, level and goal, the agent builds the
 * curriculum, and the same rows are what the bot continues from. Nothing here invents a lesson on
 * the screen: every number is read back from the account.
 */
export function CoursesScreen() {
  const router = useRouter();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [language, setLanguage] = useState("");
  const [level, setLevel] = useState<string>(LEVEL_CHOICES[0].key);
  const [goal, setGoal] = useState("");
  const [creating, setCreating] = useState(false);
  const [stage, setStage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setCourses(await listCourses());
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "تعذر تحميل كورساتك." : "Could not load your courses."));
    } finally {
      setLoading(false);
    }
  }, [isArabic]);

  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    const name = language.trim();
    if (name.length < 2) {
      setError(isArabic ? "اكتب اللغة اللي عايز تتعلمها." : "Name the language you want to learn.");
      return;
    }
    if (goal.trim().length < 2) {
      setError(isArabic ? "اكتب هدفك من الكورس في سطر." : "Say what the course is for, in one line.");
      return;
    }
    setError(null);
    setCreating(true);
    setStage(isArabic ? "بجهّز المنهج…" : "Building the curriculum…");
    try {
      const created = await createCourse({ language: name, level, goal: goal.trim() });
      setStage(isArabic ? "بكتب أول درس…" : "Writing the first lesson…");
      setFormOpen(false);
      setLanguage("");
      setGoal("");
      await load();
      router.push({ pathname: "/course", params: { id: created.course_id } } as never);
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "مش قادر أجهّز الكورس دلوقتي. جرّب تاني." : "Could not build the course. Try again."));
    } finally {
      setCreating(false);
      setStage(null);
    }
  };

  const remove = (course: CourseSummary) => {
    Alert.alert(
      isArabic ? "تمسح الكورس؟" : "Delete this course?",
      isArabic ? `«${course.title}» وكل دروسه هيتشالوا من حسابك.` : `"${course.title}" and its lessons will be removed from your account.`,
      [
        { text: isArabic ? "إلغاء" : "Cancel", style: "cancel" },
        {
          text: isArabic ? "امسح" : "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await deleteCourse(course.id);
                await load();
              } catch (cause) {
                setError(humanMessage(cause, isArabic, isArabic ? "تعذر مسح الكورس." : "Could not delete the course."));
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.heading}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>{isArabic ? "كورسات اللغات" : "Language courses"}</Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {isArabic
            ? "اختار اللغة والمستوى والهدف، وسولينا تجهّز لك منهج ودرس ورا درس. نفس التقدم في المحادثة وفي الصفحة."
            : "Pick the language, the level and the goal. Solina builds the curriculum and the lessons, and the progress is the same in the chat and here."}
        </Text>
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.textPrimary} /></View>
      ) : null}

      {error ? (
        <SulyCard style={styles.errorCard}>
          <Ionicons name="alert-circle-outline" size={20} color={colors.error} />
          <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
        </SulyCard>
      ) : null}

      {!loading && courses.length === 0 ? (
        <SulyCard style={styles.empty}>
          <Ionicons name="school-outline" size={28} color={colors.textPrimary} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{isArabic ? "لسه مفيش كورس" : "No course yet"}</Text>
          <Text style={[styles.emptyBody, { color: colors.textSecondary }]}>
            {isArabic
              ? "الكورس بيتعمل في ثلاث خطوات: اللغة، المستوى، والهدف. وبعد كده كل درس فيه جدول كلمات بثلاث أعمدة، وقواعد سريعة، وتدريب."
              : "Three steps: language, level, goal. Every lesson then has a three-column word table, quick grammar and practice."}
          </Text>
        </SulyCard>
      ) : null}

      {courses.map((course) => {
        const percent = course.lessonsTotal > 0 ? Math.round((course.lessonsDone / course.lessonsTotal) * 100) : 0;
        return (
          <Pressable
            key={course.id}
            accessibilityRole="button"
            accessibilityLabel={course.title}
            onPress={() => router.push({ pathname: "/course", params: { id: course.id } } as never)}
            onLongPress={() => remove(course)}
            style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }, pressed && styles.pressed]}
          >
            <View style={styles.cardHead}>
              <View style={styles.cardTitles}>
                <BiText numberOfLines={1} isArabic={isArabic} value={course.title} style={[styles.cardTitle, { color: colors.textPrimary }]} />
                <BiText
                  numberOfLines={1}
                  isArabic={isArabic}
                  value={`${course.language} · ${levelLabel(course.level, isArabic)} · ${course.goal}`}
                  style={[styles.cardMeta, { color: colors.textSecondary }]}
                />
              </View>
              <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={18} color={colors.textMuted} />
            </View>
            <View style={[styles.track, { backgroundColor: colors.surfaceElevated }]}>
              <View style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.textPrimary }]} />
            </View>
            <BiText
              isArabic={isArabic}
              value={isArabic
                ? `خلصت ${course.lessonsDone} من ${course.lessonsTotal}${course.nextTitle ? ` · اللي بعده: ${course.nextTitle}` : " · الكورس خلص"}`
                : `${course.lessonsDone} of ${course.lessonsTotal} done${course.nextTitle ? ` · next: ${course.nextTitle}` : " · finished"}`}
              style={[styles.cardProgress, { color: colors.textSecondary }]}
            />
          </Pressable>
        );
      })}

      {formOpen ? (
        <SulyCard style={styles.form}>
          <Text style={[styles.formTitle, { color: colors.textPrimary }]}>{isArabic ? "كورس جديد" : "New course"}</Text>

          <Text style={[styles.label, { color: colors.textSecondary }]}>{isArabic ? "اللغة" : "Language"}</Text>
          <TextInput
            value={language}
            onChangeText={setLanguage}
            placeholder={isArabic ? "مثال: الإنجليزية" : "e.g. English"}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
            editable={!creating}
          />
          <View style={styles.chips}>
            {LANGUAGE_SUGGESTIONS.map((suggestion) => (
              <Pressable
                key={suggestion}
                accessibilityRole="button"
                onPress={() => setLanguage(suggestion)}
                style={[styles.chip, { borderColor: colors.inputBorder, backgroundColor: language === suggestion ? colors.surfaceElevated : "transparent" }]}
              >
                <Text style={[styles.chipText, { color: colors.textPrimary }]}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.label, { color: colors.textSecondary }]}>{isArabic ? "المستوى" : "Level"}</Text>
          <View style={styles.chips}>
            {LEVEL_CHOICES.map((choice) => (
              <Pressable
                key={choice.key}
                accessibilityRole="button"
                accessibilityState={{ selected: level === choice.key }}
                onPress={() => setLevel(choice.key)}
                style={[styles.chip, { borderColor: colors.inputBorder, backgroundColor: level === choice.key ? colors.surfaceElevated : "transparent" }]}
              >
                <Text style={[styles.chipText, { color: colors.textPrimary }]}>{isArabic ? choice.ar : choice.en}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.label, { color: colors.textSecondary }]}>{isArabic ? "الهدف" : "Goal"}</Text>
          <TextInput
            value={goal}
            onChangeText={setGoal}
            placeholder={isArabic ? "سفر، شغل، امتحان، محادثة يومية" : "Travel, work, an exam, everyday conversation"}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
            editable={!creating}
          />

          {stage ? <Text style={[styles.stage, { color: colors.textSecondary }]}>{stage}</Text> : null}
          <View style={styles.formActions}>
            <SulyButton label={isArabic ? "ابدأ" : "Start"} onPress={() => void submit()} loading={creating} />
            <SulyButton label={isArabic ? "إلغاء" : "Cancel"} variant="ghost" onPress={() => setFormOpen(false)} disabled={creating} />
          </View>
        </SulyCard>
      ) : (
        <SulyButton label={isArabic ? "كورس جديد" : "New course"} onPress={() => setFormOpen(true)} />
      )}
    </ScrollView>
  );
}

const createStyles = (colors: ThemePalette, isArabic: boolean) => StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 18, gap: 12, paddingBottom: 40, maxWidth: 720, width: "100%", alignSelf: "center" },
  heading: { gap: 6 },
  title: { fontSize: 24, fontWeight: "900", textAlign: isArabic ? "right" : "left" },
  subtitle: { fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  center: { paddingVertical: 24, alignItems: "center" },
  errorCard: { flexDirection: "row", alignItems: "center", gap: 8 },
  errorText: { flex: 1, fontSize: 13, lineHeight: 20 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 26 },
  emptyTitle: { fontSize: 16, fontWeight: "800" },
  emptyBody: { fontSize: 13, lineHeight: 21, textAlign: "center" },
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 10 },
  pressed: { opacity: 0.85 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardTitles: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 16, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
  cardMeta: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  cardProgress: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  form: { gap: 10 },
  formTitle: { fontSize: 17, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
  label: { fontSize: 12, fontWeight: "700", marginTop: 4, textAlign: isArabic ? "right" : "left" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, fontSize: 14, textAlign: isArabic ? "right" : "left" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: isArabic ? "flex-end" : "flex-start" },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontSize: 12, fontWeight: "600" },
  stage: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
  formActions: { flexDirection: "row", gap: 10, justifyContent: "flex-end", marginTop: 4 },
});
