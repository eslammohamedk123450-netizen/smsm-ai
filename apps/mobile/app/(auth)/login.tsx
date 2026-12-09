import { useEffect, useState, useMemo } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../src/components/ui/PremiumText";
import { AppLogo } from "../../src/components/ui/AppLogo";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../src/features/auth/auth-provider";
import { mapAuthError } from "../../src/features/auth/auth-errors";
import { useSulyTheme } from "../../src/theme/ThemeProvider";
import { useAppLocale } from "../../src/theme/LocaleProvider";
import type { ThemePalette } from "../../src/theme/colors";

// One door. Google is the only way in, on the site and in the app, so a person who signs up on the
// public page is the same account record in the app and in Telegram. There is no email and password
// form: a second door would create accounts that are not the same account.
export default function LoginPage() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const router = useRouter();
  // The public page links straight into signup, so the route can open on it.
  const params = useLocalSearchParams<{ mode?: string }>();
  const { signInWithGoogle, status, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRegister = params.mode === "register";

  useEffect(() => {
    setError(null);
  }, [isRegister]);

  if (status === "authenticated" && user) return <Redirect href="/home" />;

  const continueWithGoogle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const session = await signInWithGoogle();
      if (!session.user) throw new Error("Google authentication did not return a user session.");
      router.replace("/home");
    } catch (cause) {
      setError(mapAuthError(cause, isRegister ? "signup" : "signin"));
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Pressable onPress={() => router.replace("/")} style={styles.backHome} accessibilityRole="button" accessibilityLabel="رجوع للصفحة الرئيسية">
            <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={15} color={colors.textSecondary} />
            <Text style={styles.backHomeText}>الرئيسية</Text>
          </Pressable>
          <View style={styles.brandLockup}><AppLogo size={42} /><Text style={styles.brand}>Solina</Text></View>
          <Text style={styles.tagline}>More Than AI. Your Intelligent Partner.</Text>
          <Text style={styles.heading}>{isRegister ? "الدخول بالدعوة" : "تسجيل الدخول"}</Text>
          <Text style={styles.helpText}>
            {isRegister
              ? "سولينا بالدعوة بس. لو حد جوا بعتلك رابط دعوة، افتحه وهو يدخلك على طول بحساب Google. مفيش تسجيل مفتوح للجميع."
              : "الدخول بحساب Google بس، عشان يبقى لك حساب واحد في الموقع والتطبيق وتليجرام، بنفس الاسم والبيانات."}
          </Text>

          {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}

          <Pressable
            style={[styles.googleButton, busy && styles.buttonDisabled]}
            onPress={() => void continueWithGoogle()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={isRegister ? "الدخول بالدعوة باستخدام Google" : "المتابعة باستخدام Google"}
          >
            {busy
              ? <ActivityIndicator color={colors.background} />
              : (
                // The mark reads first: in a right-to-left row the first child sits on the right.
                <View style={styles.googleRow}>
                  <Text style={styles.googleMark}>G</Text>
                  <Text style={styles.googleButtonText}>{isArabic ? "المتابعة باستخدام Google" : "Continue with Google"}</Text>
                </View>
              )}
          </Pressable>

          <Text style={styles.footNote}>
            {isRegister
              ? "مفيش كلمة مرور ولا رسالة تأكيد على البريد. من غير دعوة الحساب بيفتح بس مش بيشتغل، ومحتاج رابط دعوة من حد جوا."
              : "مفيش كلمة مرور ولا رسالة تأكيد على البريد. الحساب اللي بتدخل بيه هنا هو نفسه اللي بتدخل بيه على التطبيق."}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) { return StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scrollView: { flex: 1, width: "100%" },
  scroll: { flexGrow: 1, width: "100%", justifyContent: "center", alignItems: "stretch", padding: 20 },
  card: { width: "100%", maxWidth: 560, alignSelf: "center", padding: 28, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider },
  backHome: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 5, alignSelf: isArabic ? "flex-end" : "flex-start", marginBottom: 10, paddingVertical: 2 },
  backHomeText: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
  brandLockup: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, marginBottom: 4 },
  brand: { color: colors.textPrimary, fontSize: 30, fontWeight: "900", letterSpacing: 2 },
  tagline: { color: colors.textMuted, fontSize: 11, textAlign: "center", marginBottom: 24, letterSpacing: 0.2, direction: "ltr", writingDirection: "ltr" },
  heading: { color: colors.textPrimary, fontSize: 22, fontWeight: "700", textAlign: "right", marginBottom: 12 },
  helpText: { color: colors.textSecondary, textAlign: "right", marginBottom: 18, lineHeight: 22 },
  error: { color: colors.error, marginBottom: 12, textAlign: "right" },
  buttonDisabled: { opacity: 0.65 },
  googleButton: { minHeight: 52, borderRadius: 14, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.textPrimary, borderWidth: 1, borderColor: colors.divider },
  googleRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  googleMark: { color: colors.background, fontWeight: "900", fontSize: 17 },
  googleButtonText: { color: colors.background, fontWeight: "700", fontSize: 15 },
  footNote: { color: colors.textMuted, fontSize: 12, textAlign: "right", lineHeight: 20, marginTop: 16 },
}); }
