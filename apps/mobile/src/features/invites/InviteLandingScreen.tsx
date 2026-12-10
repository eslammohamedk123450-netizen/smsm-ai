import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { AppLogo } from "../../components/ui/AppLogo";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";
import { clearPendingInvite, rememberPendingInvite } from "./invite-pending";
import { normalizeInviteCode } from "./invite-link";
import { acceptInvite, checkInviteState, type AcceptInviteOutcome, type InviteRefusal, type PublicInviteState } from "./invites-service";

const refusalCopy: Record<InviteRefusal, { title: string; body: string }> = {
  unknown: { title: "الرابط مش مظبوط", body: "اللينك ناقص أو فيه حرف غلط. اطلب من صاحب الدعوة يبعتهولك تاني." },
  used: { title: "الدعوة اتقبلت خلاص", body: "الرابط ده استخدمه حد قبلك. اطلب دعوة جديدة." },
  expired: { title: "الدعوة انتهت", body: "الرابط ده مبقاش شغال. اطلب من صاحب الدعوة دعوة جديدة." },
  self: { title: "دي دعوتك انت", body: "الرابط ده انت اللي عملته. ابعته لحد تاني بدل ما تفتحه بنفسك." },
  already_member: { title: "الحساب ده انضم قبل كده", body: "كل حساب بينضم مرة واحدة. لو عايز تدخل، سجّل الدخول عادي." },
  no_invites: { title: "مفيش دعوات متاحة", body: "صاحب الدعوة مبقى عنده دعوات. اطلب منه دعوة جديدة لما تتاح له." },
  unavailable: { title: "حصلت مشكلة", body: "معرفناش نقبل الدعوة دلوقتي. جرّب تاني بعد شوية." },
};

/**
 * What the page says before the person reaches the Google button. A code that never existed and a
 * code that was used up get the same words on purpose, so nobody can learn which codes are real by
 * comparing the answers.
 */
const precheckCopy: Record<PublicInviteState | "checking", { title: string; body: string }> = {
  checking: { title: "بنتأكد من الرابط", body: "ثانية واحدة وندخّلك." },
  unavailable: { title: "الرابط مش شغال", body: "اللينك ده مش شغال. لو حد بعتهولك، اطلب منه يبعتهولك تاني." },
  throttled: { title: "استنى شوية", body: "جرّبنا كتير في وقت قصير. جرّب تاني بعد دقيقة." },
  open: { title: "", body: "" },
};

/**
 * What a person sees when they open an invite link. One door: Google. The code is parked in storage
 * before the browser leaves for Google, and spent the moment a session exists, so an invited person
 * ends up with one account in the site, the app and Telegram.
 */
export default function InviteLandingScreen() {
  const params = useLocalSearchParams<{ code?: string | string[] }>();
  const code = normalizeInviteCode(params.code);
  const router = useRouter();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const { signInWithGoogle, status, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AcceptInviteOutcome | null>(null);
  const [precheck, setPrecheck] = useState<PublicInviteState | "checking">("checking");
  const spent = useRef(false);

  const finishAcceptance = useCallback(async (inviteCode: string) => {
    try {
      setOutcome(await acceptInvite(inviteCode));
    } catch {
      setOutcome({ kind: "refused", reason: "unavailable" });
    } finally {
      await clearPendingInvite();
    }
  }, []);

  // A link that no longer works says so here, before the person spends a Google sign-in on it.
  useEffect(() => {
    if (!code || status === "loading" || status === "authenticated") return;
    let alive = true;
    setPrecheck("checking");
    checkInviteState(code)
      .then((state) => { if (alive) setPrecheck(state); })
      .catch(() => { if (alive) setPrecheck("throttled"); });
    return () => { alive = false; };
  }, [code, status]);

  // Somebody who is already signed in accepts on arrival, without a second trip to Google.
  useEffect(() => {
    if (!code || spent.current) return;
    if (status !== "authenticated" || !user) return;
    spent.current = true;
    void finishAcceptance(code);
  }, [code, status, user, finishAcceptance]);

  const continueWithGoogle = async () => {
    if (!code || busy) return;
    setBusy(true);
    await rememberPendingInvite(code);
    try {
      // On the web this navigates to Google; the code waits in storage for the way back.
      await signInWithGoogle();
    } catch {
      setBusy(false);
      setOutcome({ kind: "refused", reason: "unavailable" });
    }
  };

  const goHome = () => {
    router.replace((user ? "/home" : "/") as never);
  };

  const result = outcome
    ? outcome.kind === "joined"
      ? { title: "أهلاً بيك", body: "الدعوة اتقبلت، وحسابك بقى شغال. نفس الحساب في الموقع والتطبيق وتليجرام.", good: true }
      : outcome.kind === "already_joined"
        ? { title: "الدعوة دي بتاعتك", body: "انت قبلت الدعوة دي قبل كده بحسابك، ومفيش حاجة محتاجة تتعمل تاني.", good: true }
        : { ...refusalCopy[outcome.reason], good: false }
    : null;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Pressable onPress={() => router.replace("/" as never)} style={styles.backHome} accessibilityRole="button" accessibilityLabel={isArabic ? "رجوع للصفحة الرئيسية" : "Back to the home page"}>
            <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={15} color={colors.textSecondary} />
            <Text style={styles.backHomeText}>{isArabic ? "الرئيسية" : "Home"}</Text>
          </Pressable>

          <View style={styles.brandLockup}><AppLogo size={42} /><Text style={styles.brand}>Solina</Text></View>
          <Text style={styles.tagline}>More Than AI. Your Intelligent Partner.</Text>

          {!code ? (
            <>
              <Text style={styles.heading}>{refusalCopy.unknown.title}</Text>
              <Text style={styles.helpText}>{refusalCopy.unknown.body}</Text>
              <Pressable style={styles.primaryButton} onPress={goHome} accessibilityRole="button">
                <Text style={styles.primaryButtonText}>{isArabic ? "الصفحة الرئيسية" : "Home"}</Text>
              </Pressable>
            </>
          ) : result ? (
            <>
              <Text style={[styles.heading, !result.good && { color: colors.error }]}>{result.title}</Text>
              <Text style={styles.helpText}>{result.body}</Text>
              <Pressable style={styles.primaryButton} onPress={goHome} accessibilityRole="button">
                <Text style={styles.primaryButtonText}>
                  {result.good ? (isArabic ? "ادخل" : "Enter") : (isArabic ? "الصفحة الرئيسية" : "Home")}
                </Text>
              </Pressable>
            </>
          ) : status !== "authenticated" && precheck !== "open" ? (
            <>
              <Text style={styles.heading}>{precheckCopy[precheck].title}</Text>
              <Text style={styles.helpText}>{precheckCopy[precheck].body}</Text>
              {precheck === "checking" ? (
                <View style={styles.working}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.workingText}>{isArabic ? "بنتأكد من الرابط…" : "Checking the link…"}</Text>
                </View>
              ) : (
                <Pressable style={styles.primaryButton} onPress={goHome} accessibilityRole="button">
                  <Text style={styles.primaryButtonText}>{isArabic ? "الصفحة الرئيسية" : "Home"}</Text>
                </Pressable>
              )}
            </>
          ) : (
            <>
              <Text style={styles.heading}>{isArabic ? "دعوة لـ Solina" : "An invitation to Solina"}</Text>
              <Text style={styles.helpText}>
                {isArabic
                  ? "انت على باب واحد: تدخل بحساب Google، ويبقى لك حساب واحد في الموقع والتطبيق وتليجرام، بنفس الاسم والبيانات."
                  : "One door: sign in with Google, and the same account works in the site, the app and Telegram."}
              </Text>

              {status === "loading" || (status === "authenticated" && !outcome) ? (
                <View style={styles.working}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.workingText}>{isArabic ? "بنجهز حسابك…" : "Setting up your account…"}</Text>
                </View>
              ) : (
                <Pressable
                  style={[styles.primaryButton, busy && styles.buttonDisabled]}
                  onPress={() => void continueWithGoogle()}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={isArabic ? "المتابعة باستخدام Google" : "Continue with Google"}
                >
                  {busy
                    ? <ActivityIndicator color={colors.background} />
                    : (
                      <View style={styles.googleRow}>
                        <Text style={styles.googleMark}>G</Text>
                        <Text style={styles.primaryButtonText}>{isArabic ? "المتابعة باستخدام Google" : "Continue with Google"}</Text>
                      </View>
                    )}
                </Pressable>
              )}

              <Text style={styles.footNote}>
                {isArabic
                  ? "مفيش كلمة مرور ولا رسالة تأكيد على البريد. الحساب اللي بتدخل بيه هنا هو نفسه في التطبيق وتليجرام."
                  : "No password and no confirmation email. The account you sign in with here is the same one in the app and Telegram."}
              </Text>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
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
    working: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 52 },
    workingText: { color: colors.textSecondary },
    primaryButton: { minHeight: 52, borderRadius: 14, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.textPrimary, borderWidth: 1, borderColor: colors.divider },
    primaryButtonText: { color: colors.background, fontWeight: "700", fontSize: 15 },
    googleRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
    googleMark: { color: colors.background, fontWeight: "900", fontSize: 17 },
    buttonDisabled: { opacity: 0.65 },
    footNote: { color: colors.textMuted, fontSize: 12, textAlign: "right", lineHeight: 20, marginTop: 16 },
  });
}
