import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { PremiumText as Text } from "../../../components/ui/PremiumText";
import { useSulyTheme } from "../../../theme/ThemeProvider";
import { useAppLocale } from "../../../theme/LocaleProvider";
import type { ThemePalette } from "../../../theme/colors";
import type { StepLine } from "../step-list";

export interface StepsPanelProps { steps: StepLine[] }

const MARK: Record<StepLine["status"], string> = { pending: "…", running: "⟳", completed: "✓", failed: "✗" };

/** What the agent did for this reply, one line per step. Collapsible; open by default while it runs. */
export function StepsPanel({ steps }: StepsPanelProps) {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [open, setOpen] = useState(true);
  if (steps.length === 0) return null;
  const failed = steps.some((step) => step.status === "failed");
  return (
    <View style={styles.box} testID="steps-panel">
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={isArabic ? "الخطوات" : "Steps"}
        style={styles.header}
      >
        <Text style={styles.title}>{(isArabic ? "الخطوات" : "Steps") + ` (${steps.length})` + (failed ? (isArabic ? " · فيه خطوة فشلت" : " · a step failed") : "")}</Text>
        <Text style={styles.chevron}>{open ? "▾" : "▸"}</Text>
      </Pressable>
      {open ? steps.map((step) => (
        <View key={step.label} style={styles.row}>
          <Text style={[styles.mark, step.status === "failed" ? styles.failed : null]}>{MARK[step.status]}</Text>
          <Text style={styles.label}>{step.label}</Text>
        </View>
      )) : null}
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  box: { alignSelf: "flex-start", marginHorizontal: 18, marginBottom: 10, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface, minWidth: 200 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 28 },
  title: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
  chevron: { color: colors.textMuted, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 },
  mark: { color: colors.textPrimary, fontSize: 13, width: 16, textAlign: "center" },
  failed: { color: colors.error, fontWeight: "800" },
  label: { color: colors.textSecondary, fontSize: 12, flexShrink: 1 },
});
