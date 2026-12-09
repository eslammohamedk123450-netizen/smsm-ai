import { useEffect, useState, useMemo } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../src/components/ui/PremiumText";
import { AppLogo } from "../../src/components/ui/AppLogo";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../src/features/auth/auth-provider";
import { mapAuthError } from "../../src/features/auth/auth-errors";
import { useSulyTheme } from "../../src/theme/ThemeProvider";
import { useAppLocale } from "../../src/theme/LocaleProvider";
import type { ThemePalette } from "../../src/theme/colors";

type LoginMethod = "password" | "otp" | "link";
const MAX_EMAIL_ATTEMPTS = 3;
const EMAIL_COOLDOWN_SECONDS = 60;

export default function LoginPage() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const router = useRouter();
  // The public page links straight into signup, so the route can open on it.
  const params = useLocalSearchParams<{ mode?: string }>();
  const { sendEmailOtp, verifyEmailOtp, sendEmailLink, signInWithPassword, signInWithGoogle, register, status, user } = useAuth();
  const [mode, setMode] = useState<"login" | "register">(params.mode === "register" ? "register" : "login");
  const [method, setMethod] = useState<LoginMethod>("password");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [emailAttempts, setEmailAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((current) => {
        if (current <= 1) {
          setEmailAttempts(0);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  if (status === "authenticated" && user) return <Redirect href="/home" />;

  const resetMessage = () => {
    setError(null);
    setConfirmation(null);
  };
  const canSendEmail = () => {
    if (cooldownSeconds > 0) {
      setError(`استنفدت محاولات إرسال البريد. انتظر ${cooldownSeconds} ثانية قبل المحاولة مجددًا.`);
      return false;
    }
    if (emailAttempts >= MAX_EMAIL_ATTEMPTS) {
      setCooldownSeconds(EMAIL_COOLDOWN_SECONDS);
      setError(`استنفدت المحاولات الثلاث. انتظر ${EMAIL_COOLDOWN_SECONDS} ثانية قبل المحاولة مجددًا.`);
      return false;
    }
    return true;
  };
  const recordEmailAttempt = () => {
    const next = emailAttempts + 1;
    setEmailAttempts(next);
    if (next >= MAX_EMAIL_ATTEMPTS) setCooldownSeconds(EMAIL_COOLDOWN_SECONDS);
  };
  const submit = async () => {
    const cleanEmail = email.trim();
    if (busy) return;
    resetMessage();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return setError("أدخل بريدًا إلكترونيًا صحيحًا.");
    if (mode === "register") {
      if (password.length < 12) return setError("كلمة المرور يجب ألا تقل عن 12 حرفًا.");
      if (!/[A-Z]/.test(password)) return setError("أضف حرفًا إنجليزيًا كبيرًا واحدًا على الأقل.");
      if (!/[a-z]/.test(password)) return setError("أضف حرفًا إنجليزيًا صغيرًا واحدًا على الأقل.");
      if (!/\d/.test(password)) return setError("أضف رقمًا واحدًا على الأقل.");
      if (!/[^A-Za-z0-9\s]/.test(password)) return setError("أضف رمزًا واحدًا على الأقل.");
    }
    if (mode === "register" && !fullName.trim()) return setError("أدخل الاسم الكامل.");
    if (mode === "login" && method === "password" && password.length === 0) return setError("أدخل كلمة المرور.");
    if (mode === "login" && method === "otp" && codeSent && !/^\d{6}$/.test(code.trim())) {
      return setError("أدخل رمز التحقق المكوّن من 6 أرقام.");
    }

    setBusy(true);
    try {
      if (mode === "register") {
        if (!canSendEmail()) return;
        const hasSession = await register(cleanEmail, password, fullName);
        if (!hasSession) recordEmailAttempt();
        if (hasSession) router.replace("/home");
        else setConfirmation("أرسلنا رسالة تأكيد إلى بريدك الإلكتروني. افتح الرسالة واضغط «تأكيد البريد» من هذا الهاتف؛ سيفتح Solina ويكمل تسجيل دخولك تلقائيًا، ولن تحتاج إلى كتابة بياناتك مرة أخرى. إذا لم تجد الرسالة، افحص مجلد Spam.");
      } else if (method === "password") {
        const session = await signInWithPassword(cleanEmail, password);
        if (!session.user) throw new Error("Password authentication did not return a user session.");
        router.replace("/home");
      } else if (method === "otp" && codeSent) {
        const session = await verifyEmailOtp(cleanEmail, code);
        if (!session.user) throw new Error("Email verification did not return a user session.");
        setEmailAttempts(0);
        setCooldownSeconds(0);
        router.replace("/home");
      } else if (method === "otp") {
        if (!canSendEmail()) return;
        await sendEmailOtp(cleanEmail);
        recordEmailAttempt();
        setCodeSent(true);
        setConfirmation("أرسلنا رمز تحقق من 6 أرقام إلى بريدك الإلكتروني.");
      } else {
        if (!canSendEmail()) return;
        await sendEmailLink(cleanEmail);
        recordEmailAttempt();
        setLinkSent(true);
        setConfirmation("أرسلنا رابط تسجيل الدخول إلى بريدك الإلكتروني. افتحه على هذا الجهاز للمتابعة.");
      }
    } catch (cause) {
      setError(mapAuthError(cause, mode === "register" ? "signup" : "signin"));
    } finally {
      setBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    if (busy) return;
    setBusy(true);
    resetMessage();
    try {
      const session = await signInWithGoogle();
      if (!session.user) throw new Error("Google authentication did not return a user session.");
      router.replace("/home");
    } catch (cause) {
      setError(mapAuthError(cause));
      setBusy(false);
    }
  };

  const resend = async () => {
    const cleanEmail = email.trim();
    if (busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return;
    setBusy(true);
    resetMessage();
    try {
      if (!canSendEmail()) return;
      await sendEmailOtp(cleanEmail);
      recordEmailAttempt();
      setCode("");
      setConfirmation("أرسلنا رمز تحقق جديدًا إلى بريدك الإلكتروني.");
    } catch (cause) {
      setError(mapAuthError(cause));
    } finally {
      setBusy(false);
    }
  };

  const changeLoginMethod = () => {
    setMethod((current) => current === "otp" ? "link" : "otp");
    setCode("");
    setCodeSent(false);
    setLinkSent(false);
    resetMessage();
  };
  const changeMode = () => {
    setMode((current) => current === "login" ? "register" : "login");
    setCodeSent(false);
    setLinkSent(false);
    setCode("");
    resetMessage();
  };
  const changeEmail = (value: string) => {
    setEmail(value);
    setCodeSent(false);
    setLinkSent(false);
    setCode("");
    resetMessage();
  };

  const isRegister = mode === "register";
  const isVerifyingCode = !isRegister && method === "otp" && codeSent;
  const attemptsRemaining = Math.max(0, MAX_EMAIL_ATTEMPTS - emailAttempts);

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Pressable onPress={() => router.replace("/")} style={styles.backHome} accessibilityRole="button" accessibilityLabel={isRegister ? "رجوع للصفحة الرئيسية" : "رجوع للصفحة الرئيسية"}>
              <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={15} color={colors.textSecondary} />
              <Text style={styles.backHomeText}>الرئيسية</Text>
            </Pressable>
            <View style={styles.brandLockup}><AppLogo size={42} /><Text style={styles.brand}>Solina</Text></View>
            <Text style={styles.tagline}>More Than AI. Your Intelligent Partner.</Text>
            <Text style={styles.heading}>{isRegister ? "إنشاء حساب" : isVerifyingCode ? "أدخل رمز التحقق" : "تسجيل الدخول"}</Text>
            {isRegister && <TextInput value={fullName} onChangeText={setFullName} placeholder="الاسم الكامل" placeholderTextColor={colors.textMuted} style={styles.input} autoComplete="name" returnKeyType="next" />}
            <TextInput value={email} onChangeText={changeEmail} placeholder="البريد الإلكتروني" placeholderTextColor={colors.textMuted} style={styles.input} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" returnKeyType="next" />

            {isRegister ? (
              <TextInput value={password} onChangeText={setPassword} placeholder="كلمة المرور" placeholderTextColor={colors.textMuted} style={styles.input} secureTextEntry autoComplete="new-password" returnKeyType="go" onSubmitEditing={() => void submit()} />
            ) : method === "password" ? (
              <TextInput value={password} onChangeText={setPassword} placeholder="كلمة المرور" placeholderTextColor={colors.textMuted} style={styles.input} secureTextEntry autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={() => void submit()} />
            ) : isVerifyingCode ? (
              <>
                <Text style={styles.helpText}>أدخل الرمز المكوّن من 6 أرقام الذي أرسلناه إلى بريدك.</Text>
                <TextInput value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" placeholderTextColor={colors.textMuted} style={[styles.input, styles.codeInput]} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" maxLength={6} returnKeyType="go" onSubmitEditing={() => void submit()} />
                <Pressable style={styles.secondaryAction} disabled={busy} onPress={() => void resend()}><Text style={styles.link}>إعادة إرسال الرمز</Text></Pressable>
              </>
            ) : null}

            {linkSent && !isRegister && <Pressable style={styles.secondaryAction} disabled={busy} onPress={() => void submit()}><Text style={styles.link}>إعادة إرسال رابط الدخول</Text></Pressable>}
            {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            {confirmation && <Text accessibilityRole="status" style={styles.success}>{confirmation}</Text>}
            {!isVerifyingCode && method !== "password" && <Text style={styles.attempts}>المحاولات المتاحة لإرسال البريد: {attemptsRemaining} من {MAX_EMAIL_ATTEMPTS}{cooldownSeconds > 0 ? ` — متاح بعد ${cooldownSeconds} ثانية` : ""}</Text>}
            <Pressable style={[styles.button, busy && styles.buttonDisabled]} onPress={() => void submit()} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.buttonText}>{isRegister ? "إنشاء الحساب" : isVerifyingCode ? "تأكيد الرمز والدخول" : method === "password" ? "دخول" : method === "otp" ? "إرسال رمز التحقق" : "إرسال رابط تسجيل الدخول"}</Text>}
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={styles.divider} />
              <Text style={styles.dividerText}>أو</Text>
              <View style={styles.divider} />
            </View>
            <Pressable
              style={[styles.googleButton, busy && styles.buttonDisabled]}
              onPress={() => void continueWithGoogle()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="المتابعة باستخدام Google"
            >
              <Text style={styles.googleButtonText}>G&nbsp;&nbsp; المتابعة باستخدام Google</Text>
            </Pressable>

            {!isRegister && (
              <Pressable style={styles.modeToggle} disabled={busy} onPress={changeLoginMethod}>
                <Text style={styles.link}>{method === "password" ? "استخدم رمز تحقق بالبريد بدل كلمة المرور" : method === "otp" ? "استخدم كلمة المرور بدل رمز البريد" : "استخدم كلمة المرور بدل رابط البريد"}</Text>
              </Pressable>
            )}
            <Pressable style={styles.modeToggle} disabled={busy} onPress={changeMode}>
              <Text style={styles.link}>{isRegister ? "لديك حساب؟ تسجيل الدخول" : "إنشاء حساب جديد"}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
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
  brandMark: { width: 42, height: 42, borderRadius: 13, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  brandMarkText: { color: colors.onPrimary, fontSize: 25, fontWeight: "900" },
  brand: { color: colors.textPrimary, fontSize: 30, fontWeight: "900", letterSpacing: 2 },
  tagline: { color: colors.textMuted, fontSize: 11, textAlign: "center", marginBottom: 24, letterSpacing: 0.2, direction: "ltr", writingDirection: "ltr" },
  heading: { color: colors.textPrimary, fontSize: 22, fontWeight: "700", textAlign: "right", marginBottom: 16 },
  input: { width: "100%", height: 52, borderRadius: 12, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.inputBackground, color: colors.textPrimary, paddingHorizontal: 14, marginBottom: 12, textAlign: "auto" },
  codeInput: { textAlign: "center", fontSize: 24, letterSpacing: 8, fontWeight: "700" },
  helpText: { color: colors.textSecondary, textAlign: "right", marginBottom: 10, lineHeight: 22 },
  secondaryAction: { alignSelf: "flex-start", paddingVertical: 6, paddingHorizontal: 4 },
  error: { color: colors.error, marginBottom: 12, textAlign: "right" },
  success: { color: colors.success, marginBottom: 12, textAlign: "right", lineHeight: 22 },
  attempts: { color: colors.textMuted, marginBottom: 8, textAlign: "right", fontSize: 12 },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, marginTop: 8 },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: colors.onPrimary, fontWeight: "700", fontSize: 16, textAlign: "center", paddingHorizontal: 8 },
  modeToggle: { marginTop: 14, alignItems: "center", padding: 8 },
  link: { color: colors.accent, textAlign: "center" },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 18 },
  divider: { flex: 1, height: 1, backgroundColor: colors.divider },
  dividerText: { color: colors.textMuted, fontSize: 13 },
  googleButton: { minHeight: 50, borderRadius: 14, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.textPrimary, borderWidth: 1, borderColor: colors.divider },
  googleButtonText: { color: colors.background, fontWeight: "700", fontSize: 15 },
}); }
