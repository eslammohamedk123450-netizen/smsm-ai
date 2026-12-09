import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { AppLogo } from "../../components/ui/AppLogo";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { CopyControl, PrimaryButton, useVaultKit } from "./vault-ui";
import { vaultService, type VaultHandoffPreview } from "./vault-service";
import { humanMessage } from "../../lib/errors/human-message";

/**
 * The page a credential hand-off link opens. No account needed: whoever holds the link is the
 * recipient. It shows one value, once, and then the link is spent. Nothing is logged or kept.
 */
export default function VaultHandoffScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const kit = useVaultKit();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);

  const [preview, setPreview] = useState<VaultHandoffPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<{ label: string; value: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    void (async () => {
      const state = await vaultService.previewHandoff(token);
      if (!active) return;
      setPreview(state);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [token]);

  const open = useCallback(async () => {
    if (!token || busy) return;
    setBusy(true);
    setError("");
    try {
      setOpened(await vaultService.openHandoff(token));
    } catch (cause) {
      setError(humanMessage(cause, isArabic, "تعذّر فتح الرابط."));
    } finally {
      setBusy(false);
    }
  }, [busy, token]);

  const shell = (children: React.ReactNode) => (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.shell}>{children}</View>
      </ScrollView>
    </SafeAreaView>
  );

  const card = (children: React.ReactNode, accent?: "ok" | "warn") => (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
      <View style={[styles.brandRow, { ...kit.rowStyle }]}>
        <AppLogo size={44} />
        <View style={styles.brandText}>
          <Text style={[styles.brandName, { color: colors.textPrimary, textAlign: kit.align }]}>Solina</Text>
          <Text style={[styles.eyebrow, { color: colors.textMuted, textAlign: kit.align }]}>تسليم بيانات اعتماد</Text>
        </View>
      </View>
      {accent ? (
        <View style={[styles.statusPill, { ...kit.rowStyle, backgroundColor: colors.surfaceElevated }]}>
          <Ionicons name={accent === "ok" ? "lock-open-outline" : "lock-closed-outline"} size={12} color={colors.textSecondary} />
          <Text style={[styles.statusPillText, { color: colors.textSecondary }]}>{accent === "ok" ? "رابط لمرة واحدة" : "الرابط مقفول"}</Text>
        </View>
      ) : null}
      {children}
    </View>
  );

  if (loading) {
    return shell(
      <View style={styles.centerBlock}>
        <ActivityIndicator color={colors.primary} />
        <Text style={[styles.body, { color: colors.textMuted, textAlign: "center" }]}>بنجهّز الرابط…</Text>
      </View>,
    );
  }

  if (opened) {
    return shell(
      card(
        <>
          <View style={[styles.iconTile, { backgroundColor: colors.surfaceElevated }]}>
            <Ionicons name="checkmark-circle-outline" size={24} color={colors.textPrimary} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary, textAlign: kit.align }]}>{opened.label || "بيانات الاعتماد"}</Text>
          <Text style={[styles.body, { color: colors.textSecondary, textAlign: kit.align }]}>
            انسخ القيمة دلوقتي. الرابط خلص بعد العرض ده ومش هيفتح تاني.
          </Text>
          <View style={[styles.valueBox, { borderColor: colors.divider, backgroundColor: colors.background }]}>
            <Text selectable style={[styles.value, { color: colors.textPrimary }]}>{opened.value}</Text>
          </View>
          <CopyControl value={opened.value} label="انسخ القيمة" />
          <View style={[styles.noteRow, { ...kit.rowStyle, backgroundColor: colors.surfaceElevated }]}>
            <Ionicons name="alert-circle-outline" size={14} color={colors.textSecondary} />
            <Text style={[styles.noteText, { color: colors.textSecondary, textAlign: kit.align }]}>
              متحطهاش في شات، ومتبعتهاش تاني من الصفحة دي.
            </Text>
          </View>
        </>,
        "ok",
      ),
    );
  }

  if (!preview || preview.state !== "open") {
    const reason = !preview || preview.state === "invalid"
      ? "الرابط غير صالح."
      : preview.state === "opened"
        ? "هذا الرابط استُخدم من قبل ولا يفتح مرة أخرى."
        : "انتهت صلاحية هذا الرابط. اطلب رابطًا جديدًا.";
    return shell(
      card(
        <>
          <View style={[styles.iconTile, { backgroundColor: colors.surfaceElevated }]}>
            <Ionicons name="lock-closed-outline" size={24} color={colors.textSecondary} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary, textAlign: kit.align }]}>الرابط مش شغال</Text>
          <Text style={[styles.body, { color: colors.textSecondary, textAlign: kit.align }]}>{reason}</Text>
          <Text style={[styles.hint, { color: colors.textMuted, textAlign: kit.align }]}>
            لو محتاج القيمة، اطلب من صاحب الخزنة رابط جديد.
          </Text>
        </>,
        "warn",
      ),
    );
  }

  return shell(
    card(
      <>
        <Text style={[styles.title, { color: colors.textPrimary, textAlign: kit.align }]}>
          {preview.label ? `الرابط يسلّم: ${preview.label}` : "الرابط يسلّم بيانات اعتماد"}
        </Text>
        <Text style={[styles.body, { color: colors.textSecondary, textAlign: kit.align }]}>
          الرابط يفتح مرة واحدة بس. أول ما تدوس، القيمة تظهرلك وتنسخها، وبعدها الرابط ينتهي للأبد.
        </Text>
        {error ? <Text style={[styles.error, { color: colors.error, textAlign: kit.align }]}>{error}</Text> : null}
        <PrimaryButton label="إظهار القيمة" onPress={() => void open()} loading={busy} />
        <Text style={[styles.hint, { color: colors.textMuted, textAlign: kit.align }]}>
          لو مش متأكد إن الرابط ده جاي من صاحب الخزنة، اقفله ومتدوسش.
        </Text>
      </>,
      "ok",
    ),
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  const align = isArabic ? "right" as const : "left" as const;
  return StyleSheet.create({
    screen: { flex: 1 },
    content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 16, paddingVertical: 32 },
    shell: { width: "100%", maxWidth: 520, alignSelf: "center" },
    centerBlock: { alignItems: "center", gap: 10, paddingVertical: 40 },
    card: { borderWidth: 1, borderRadius: 20, padding: 20, gap: 12 },
    brandRow: { alignItems: "center", gap: 12, paddingBottom: 2 },
    brandText: { gap: 2, flex: 1, minWidth: 0 },
    brandName: { fontSize: 16, fontWeight: "900", letterSpacing: 1.5 },
    eyebrow: { fontSize: 11, fontWeight: "600" },
    statusPill: { alignSelf: "flex-start", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
    statusPillText: { fontSize: 10.5, fontWeight: "700" },
    iconTile: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
    title: { fontSize: 19, fontWeight: "800", lineHeight: 27 },
    body: { fontSize: 13, lineHeight: 21 },
    hint: { fontSize: 11.5, lineHeight: 18 },
    error: { fontSize: 12.5 },
    valueBox: { borderWidth: 1, borderRadius: 12, padding: 12 },
    value: { fontSize: 12.5, fontFamily: "monospace", textAlign: align },
    noteRow: { alignItems: "center", gap: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
    noteText: { fontSize: 11.5, lineHeight: 17, flex: 1 },
  });
}
