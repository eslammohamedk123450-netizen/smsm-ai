import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { AppLogo } from "../../components/ui/AppLogo";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";

/**
 * Where an account that signed in without an invite lands. Signup is invite-only, so this says what
 * is missing and what to do about it, and offers the way out: no app behind it, no dead end.
 */
export default function InviteRequiredScreen() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const router = useRouter();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await logout();
      router.replace("/" as never);
    } catch {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.card}>
        <View style={styles.brandLockup}><AppLogo size={42} /><Text style={styles.brand}>Solina</Text></View>
        <Text style={styles.heading}>{isArabic ? "سولينا بالدعوة بس" : "Solina is invite-only"}</Text>
        <Text style={styles.body}>
          {isArabic
            ? "الحساب ده اتفتح، بس لسه محتاج دعوة عشان يشتغل. لو حد جوا بعتلك رابط دعوة، افتحه من نفس الجهاز وهيدخلك على طول بنفس الحساب ده."
            : "This account opened, but it still needs an invite to work. If somebody inside sent you an invite link, open it on this device and it will let you in with this same account."}
        </Text>
        <Text style={styles.hint}>
          {isArabic
            ? "مفيش تسجيل مفتوح: كل حساب بيدخل بدعوة من حد جوه، والدعوة بتتحسب من رصيده."
            : "There is no open signup: every account comes in through somebody's invite, and that invite is spent from their allowance."}
        </Text>

        <Pressable style={styles.primaryButton} onPress={() => router.replace("/" as never)} accessibilityRole="button">
          <Text style={styles.primaryButtonText}>{isArabic ? "رجوع للصفحة الرئيسية" : "Back to the home page"}</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={() => void leave()} disabled={busy} accessibilityRole="button">
          {busy ? <ActivityIndicator color={colors.textSecondary} /> : (
            <Text style={styles.secondaryButtonText}>{isArabic ? "خروج من الحساب" : "Sign out"}</Text>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background, justifyContent: "center", padding: 20 },
    card: { width: "100%", maxWidth: 560, alignSelf: "center", padding: 28, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, gap: 12 },
    brandLockup: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
    brand: { color: colors.textPrimary, fontSize: 28, fontWeight: "900", letterSpacing: 2 },
    heading: { color: colors.textPrimary, fontSize: 21, fontWeight: "800", textAlign: "right" },
    body: { color: colors.textSecondary, textAlign: "right", lineHeight: 22 },
    hint: { color: colors.textMuted, textAlign: "right", lineHeight: 20, fontSize: 12 },
    primaryButton: { minHeight: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.textPrimary, marginTop: 6 },
    primaryButtonText: { color: colors.background, fontWeight: "700", fontSize: 15 },
    secondaryButton: { minHeight: 44, alignItems: "center", justifyContent: "center" },
    secondaryButtonText: { color: colors.textSecondary, fontWeight: "700", fontSize: 13 },
  });
}
