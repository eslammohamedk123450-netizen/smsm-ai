import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { vaultService, type VaultLinkPreview } from "./vault-service";
import { humanMessage } from "../../lib/errors/human-message";

/**
 * The page a capture link opens. The value typed here goes straight to the
 * vault and is dropped from component state on success: nothing on this screen
 * can show it again afterwards.
 */
export default function VaultCaptureScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const { user, status } = useAuth();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);

  const [preview, setPreview] = useState<VaultLinkPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ label: string } | null>(null);

  useEffect(() => {
    let active = true;
    if (!token) {
      // A bare /vault is the vault itself, not a broken link. Only an entry that carries a token
      // is a capture link, so a bookmark or a fresh tab lands where the person meant to go.
      setLoading(false);
      if (status !== "loading") router.replace(user ? "/(protected)/vault" : "/login");
      return () => { active = false; };
    }
    void (async () => {
      const result = await vaultService.previewLink(token);
      if (!active) return;
      setPreview(result);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [token, router, status, user]);

  const submit = useCallback(async () => {
    if (!token || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await vaultService.redeemLink(token, value);
      setValue("");
      setSaved({ label: result.label });
    } catch (cause) {
      setValue("");
      setError(humanMessage(cause, isArabic, "تعذّر حفظ السر."));
    } finally {
      setBusy(false);
    }
  }, [busy, token, value]);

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
          <Text style={[styles.title, { color: colors.textPrimary }]}>سجّل الدخول لإكمال إضافة السر</Text>
          <Text style={[styles.muted, { color: colors.textSecondary }]}>
            الرابط مرتبط بحسابك، ويبقى صالحًا لمرة واحدة فقط. سجّل الدخول ثم افتح الرابط مرة أخرى.
          </Text>
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.push("/login" as never)}>
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>تسجيل الدخول</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (saved) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>تم حفظ «{saved.label}»</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            القيمة محفوظة في خزنتك ولا يمكن عرضها مرة أخرى — لا لك ولا للوكيل. يمكنك حذفها من الخزنة في أي وقت، أو إلغاء أي إذن استخدام منحته لها.
          </Text>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            الرابط انتهى بعد هذا الحفظ. لإضافة قيمة جديدة لنفس السر، اطلب رابطًا جديدًا.
          </Text>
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
      : preview.state === "used"
        ? "هذا الرابط استُخدم من قبل."
        : preview.state === "revoked"
          ? "أُلغي هذا الرابط قبل استخدامه."
          : "انتهت صلاحية هذا الرابط.";
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>الرابط لا يعمل</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{reason}</Text>
          <Text style={[styles.muted, { color: colors.textMuted }]}>اطلب من الوكيل رابطًا جديدًا.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>إضافة «{preview.label}»</Text>
        {preview.description ? <Text style={[styles.body, { color: colors.textSecondary }]}>{preview.description}</Text> : null}

        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
          <Text style={[styles.cardLabel, { color: colors.textSecondary }]}>ما يُسمح باستخدامه فيه</Text>
          <Text style={[styles.cardValue, { color: colors.textPrimary }]}>{preview.allowedActions.join(", ") || "غير محدد"}</Text>
          <Text style={[styles.cardLabel, { color: colors.textSecondary }]}>أقصى عدد استخدامات</Text>
          <Text style={[styles.cardValue, { color: colors.textPrimary }]}>{preview.maxUses}</Text>
        </View>

        <Text style={[styles.body, { color: colors.textSecondary }]}>
          بعد الحفظ لا يمكنك ولا يمكن للوكيل قراءة القيمة مرة أخرى. استخدمها كأنها غير قابلة للنسخ.
        </Text>

        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder="ألصق المفتاح هنا"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
        />

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}

        <TouchableOpacity
          onPress={() => void submit()}
          disabled={busy || value.trim().length === 0}
          style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy || value.trim().length === 0 ? 0.6 : 1 }]}
        >
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>{busy ? "جارٍ الحفظ…" : "حفظ في الخزنة"}</Text>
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
    muted: { fontSize: 12, lineHeight: 18, textAlign: align },
    card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 4 },
    cardLabel: { fontSize: 12, fontWeight: "600", textAlign: align },
    cardValue: { fontSize: 14, fontWeight: "700", textAlign: align, marginBottom: 6 },
    input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14, fontSize: 15, textAlign: align },
    error: { fontSize: 13, textAlign: align },
    primaryButton: { borderRadius: 12, paddingVertical: 14, alignItems: "center" },
    primaryButtonText: { fontSize: 15, fontWeight: "800" },
  });
}
