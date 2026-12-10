import { Redirect, Slot } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { PremiumText as Text } from "../../src/components/ui/PremiumText";
import { MainNavigation } from "../../src/components/navigation/MainNavigation";
import { useAuth } from "../../src/features/auth/auth-provider";
import { readAdmission } from "../../src/features/auth/admission";
import { admissionWhileChecking } from "../../src/features/auth/session-stability";
import { useSulyTheme } from "../../src/theme/ThemeProvider";

export default function ProtectedLayout() {
  const { user, status, configurationError } = useAuth();
  const { colors } = useSulyTheme();
  // Signup is invite-only: an account that signed in without an invite exists, but nothing behind
  // this layout is open to it. `null` is "still asking"; a question that fails resolves to
  // "admitted", because a network blip must never lock somebody out of their own account.
  const [admitted, setAdmitted] = useState<boolean | null>(null);
  // The last answer and the account it belongs to. A token refresh re-emits the same person, and
  // re-checking must never blank the screen under a running turn: that is how a sent message looked
  // lost while it was on its way.
  const admissionRef = useRef<{ userId: string; admitted: boolean } | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      admissionRef.current = null;
      setAdmitted(null);
      return;
    }
    setAdmitted(admissionWhileChecking(admissionRef.current, userId));
    let active = true;
    void readAdmission()
      .then((value) => {
        if (!active) return;
        // A failed read is not an answer: keep the last one for this account. With no answer yet,
        // it opens rather than locking somebody out of their own account.
        if (value === null) { setAdmitted(admissionWhileChecking(admissionRef.current, userId) ?? true); return; }
        admissionRef.current = { userId, admitted: value };
        setAdmitted(value);
      })
      .catch(() => { if (active) setAdmitted(admissionWhileChecking(admissionRef.current, userId) ?? true); });
    return () => { active = false; };
  }, [userId]);

  if (status === "loading") {
    return <View style={[styles.center, { backgroundColor: colors.background }]}><ActivityIndicator color={colors.textPrimary} /></View>;
  }
  if (status === "misconfigured") {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorTitle, { color: colors.error }]}>إعداد التطبيق غير مكتمل</Text>
        <Text style={[styles.message, { color: colors.textSecondary }]}>{configurationError}</Text>
      </View>
    );
  }
  if (!user) return <Redirect href="/login" />;
  if (admitted === false) return <Redirect href="/invite-required" />;
  if (admitted === null) {
    return <View style={[styles.center, { backgroundColor: colors.background }]}><ActivityIndicator color={colors.textPrimary} /></View>;
  }
  return <MainNavigation><Slot /></MainNavigation>;
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 10 },
  errorTitle: { fontSize: 20, fontWeight: "800", textAlign: "center" },
  message: { textAlign: "center", maxWidth: 500, lineHeight: 22 },
});
