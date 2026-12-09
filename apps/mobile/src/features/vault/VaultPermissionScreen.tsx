import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { vaultService, type VaultPermissionPreview } from "./vault-service";
import { humanMessage } from "../../lib/errors/human-message";

type Answer = { scope: string | null; usesLimit: number | null; expiresAt: string | null };

/**
 * The page a permission link opens. The answer is the user's, and the two
 * "yes" answers are different: once covers a single use in a short window,
 * always lasts until revoked or the secret reaches its own ceiling.
 */
export default function VaultPermissionScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const { user, status } = useAuth();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);

  const [preview, setPreview] = useState<VaultPermissionPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    void (async () => {
      const result = await vaultService.previewPermission(token);
      if (!active) return;
      setPreview(result);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [token]);

  const decide = async (decision: "once" | "always" | "denied") => {
    if (!token || busy) return;
    setError("");
    setBusy(decision);
    try {
      const result = await vaultService.answerPermission(token, decision);
      if (decision === "denied") setDenied(true);
      else setAnswer(result);
    } catch (cause) {
      setError(humanMessage(cause, isArabic, "تعذّر حفظ ردك."));
    } finally {
      setBusy(null);
    }
  };

  if (status === "loading" || loading) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ActivityIndicator style={styles.spinner} color={colors.primary} />
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>سجّل الدخول لمراجعة الطلب</Text>
          <Text style={[styles.muted, { color: colors.textSecondary }]}>
            الطلب مرتبط بحسابك، ويبقى صالحًا لمرة واحدة فقط. سجّل الدخول ثم افتح الرابط مرة أخرى.
          </Text>
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.push("/login" as never)}>
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>تسجيل الدخول</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (denied) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>تم الرفض</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            لن يستخدم الوكيل هذا السر في هذا العمل. الطلب محفوظ في سجل الخزنة كطلب مرفوض.
          </Text>
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.replace("/(protected)/vault" as never)}>
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>فتح الخزنة</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (answer) {
    const once = answer.scope === "once";
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{once ? "سُمح مرة واحدة" : "سُمح دائمًا"}</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            {once
              ? "استخدام واحد فقط، وينتهي الإذن بعده أو بعد ١٥ دقيقة إذا لم يُستخدم."
              : `يبقى الإذن ساريًا حتى تلغيه أو يصل السر إلى حده. المتاح الآن ${answer.usesLimit ?? 0} استخدامًا.`}
          </Text>
          <Text style={[styles.muted, { color: colors.textMuted }]}>يمكنك إلغاء الإذن من صفحة الخزنة في أي وقت.</Text>
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.replace("/(protected)/vault" as never)}>
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>فتح الخزنة</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!preview || preview.state !== "open") {
    const reason = !preview
      ? "الرابط غير صالح أو لا يخص حسابك."
      : preview.state === "expired"
        ? "انتهت صلاحية هذا الطلب."
        : "تم الرد على هذا الطلب من قبل.";
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>الطلب لا يعمل</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{reason}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const remaining = Math.max(preview.maxUses - preview.usesCount, 0);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>طلب إذن استخدام</Text>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          الوكيل يطلب استخدام «{preview.label}» في: {preview.actionKey}
        </Text>
        {preview.reason ? <Text style={[styles.reason, { color: colors.textPrimary }]}>السبب: {preview.reason}</Text> : null}
        <Text style={[styles.muted, { color: colors.textMuted }]}>
          استُخدم هذا السر {preview.usesCount} من {preview.maxUses} مرة. المتاح {remaining}.
        </Text>

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}

        <TouchableOpacity
          onPress={() => void decide("once")}
          disabled={busy !== null}
          style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
        >
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>السماح مرة واحدة</Text>
          <Text style={[styles.buttonHint, { color: colors.onPrimary }]}>استخدام واحد، وينتهي بعد ١٥ دقيقة على الأكثر</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => void decide("always")}
          disabled={busy !== null}
          style={[styles.secondaryButton, { borderColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
        >
          <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>السماح دائمًا</Text>
          <Text style={[styles.buttonHint, { color: colors.textSecondary }]}>
            حتى تلغيه، وبحد أقصى {remaining} استخدامًا
          </Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => void decide("denied")} disabled={busy !== null} style={styles.denyButton}>
          <Text style={[styles.denyButtonText, { color: colors.error }]}>رفض</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  const align = isArabic ? "right" as const : "left" as const;
  return StyleSheet.create({
    screen: { flex: 1 },
    content: { padding: 20, gap: 14 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
    spinner: { marginTop: 40 },
    title: { fontSize: 20, fontWeight: "800", textAlign: align },
    body: { fontSize: 14, lineHeight: 21, textAlign: align },
    reason: { fontSize: 14, lineHeight: 21, fontWeight: "600", textAlign: align },
    muted: { fontSize: 12, lineHeight: 18, textAlign: align },
    error: { fontSize: 13, textAlign: align },
    primaryButton: { borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, alignItems: "center", gap: 2 },
    primaryButtonText: { fontSize: 15, fontWeight: "800" },
    buttonHint: { fontSize: 11 },
    secondaryButton: { borderRadius: 12, borderWidth: 1, paddingVertical: 14, paddingHorizontal: 16, alignItems: "center", gap: 2 },
    secondaryButtonText: { fontSize: 15, fontWeight: "800" },
    denyButton: { paddingVertical: 12, alignItems: "center" },
    denyButtonText: { fontSize: 14, fontWeight: "700" },
  });
}
