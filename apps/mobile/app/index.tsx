import { useMemo } from "react";
import { Redirect } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { PremiumText as Text } from "../src/components/ui/PremiumText";
import { useAuth } from "../src/features/auth/auth-provider";
import { LandingScreen } from "../src/features/public/LandingScreen";
import { useSulyTheme } from "../src/theme/ThemeProvider";
import type { ThemePalette } from "../src/theme/colors";

export default function HomeRoute() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { user, status, configurationError } = useAuth();
  if (status === "loading") {
    return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
  }
  if (status === "misconfigured") {
    return <View style={styles.center}><Text style={styles.errorTitle}>إعداد التطبيق غير مكتمل</Text><Text style={styles.text}>{configurationError}</Text></View>;
  }
  // A visitor who is not signed in sees the product itself, not a login wall.
  if (!user) return <LandingScreen />;
  return <Redirect href="/home" />;
}

function createStyles(colors: ThemePalette) { return StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24, backgroundColor: colors.background },
  errorTitle: { color: colors.error, fontSize: 20, fontWeight: "700", marginBottom: 12, textAlign: "center" },
  text: { color: colors.textSecondary, textAlign: "center", maxWidth: 500 },
}); }
