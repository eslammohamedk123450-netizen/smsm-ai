import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";
import { vaultService, type VaultHandoffPreview } from "./vault-service";

/**
 * The page a credential hand-off link opens. No account needed: whoever holds the link is the
 * recipient. It shows one value, once, and then the link is spent. Nothing is logged or kept.
 */
export default function VaultHandoffScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { show } = useToast();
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
      setError(cause instanceof Error ? cause.message : "تعذّر فتح الرابط.");
    } finally {
      setBusy(false);
    }
  }, [busy, token]);

  if (loading) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ActivityIndicator style={styles.spinner} color={colors.primary} />
      </SafeAreaView>
    );
  }

  if (opened) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{opened.label || "بيانات الاعتماد"}</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            انسخ القيمة الآن. هذا الرابط انتهى بعد العرض، ولا يمكن فتحه مرة أخرى.
          </Text>
          <View style={[styles.valueBox, { borderColor: colors.divider, backgroundColor: colors.surface }]}>
            <Text selectable style={[styles.value, { color: colors.textPrimary }]}>{opened.value}</Text>
            <TouchableOpacity
              style={styles.inlineAction}
              onPress={() => { void Clipboard.setStringAsync(opened.value); show("تم النسخ.", "success"); }}
            >
              <Ionicons name="copy-outline" size={16} color={colors.primary} />
              <Text style={[styles.inlineActionText, { color: colors.primary }]}>نسخ</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            احفظها في مكان آمن. لا تضعها في محادثة، ولا ترسلها مرة أخرى عبر هذه الصفحة.
          </Text>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!preview || preview.state !== "open") {
    const reason = !preview || preview.state === "invalid"
      ? "الرابط غير صالح."
      : preview.state === "opened"
        ? "هذا الرابط استُخدم من قبل ولا يفتح مرة أخرى."
        : "انتهت صلاحية هذا الرابط. اطلب رابطًا جديدًا.";
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={34} color={colors.textMuted} />
          <Text style={[styles.title, { color: colors.textPrimary }]}>الرابط لا يعمل</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{reason}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>تسليم بيانات اعتماد</Text>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          {preview.label ? `الرابط يسلّم: ${preview.label}.` : "الرابط يسلّم بيانات اعتماد."} يُفتح مرة واحدة فقط، وبعد العرض ينتهي.
        </Text>
        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
        <TouchableOpacity
          disabled={busy}
          onPress={() => void open()}
          style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
        >
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
            {busy ? "جارٍ الفتح…" : "إظهار القيمة"}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1 },
    content: { padding: 16, gap: 14, paddingBottom: 40 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24 },
    title: { fontSize: 22, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
    body: { fontSize: 13, lineHeight: 20, textAlign: isArabic ? "right" : "left" },
    hint: { fontSize: 11, lineHeight: 17, textAlign: isArabic ? "right" : "left" },
    spinner: { marginTop: 8 },
    error: { textAlign: "center" },
    valueBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 12, gap: 8 },
    value: { fontSize: 13, fontFamily: "monospace", textAlign: "left" },
    inlineAction: { flexDirection: "row", alignItems: "center", gap: 4 },
    inlineActionText: { fontSize: 13, fontWeight: "700" },
    primaryButton: { borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 4 },
    primaryButtonText: { fontSize: 14, fontWeight: "800" },
  });
}
