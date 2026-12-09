import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { AppLogo } from "../../components/ui/AppLogo";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";

type IconName = keyof typeof Ionicons.glyphMap;

const FEATURES: { icon: IconName; ar: string; arBody: string; en: string; enBody: string }[] = [
  {
    icon: "chatbubbles-outline",
    ar: "محادثة تفهمك",
    arBody: "اسأل بالعامية أو بالفصحى، والرد ييجي على المقصود مش على شكل السؤال.",
    en: "A conversation that understands you",
    enBody: "Ask in Arabic or English and get an answer to what you meant, not a reformatted question.",
  },
  {
    icon: "sparkles-outline",
    ar: "وضع الوكيل",
    arBody: "مهام متعددة الخطوات: يخطط، ينفذ بالأدوات المتاحة، ويقولك عمل إيه بالظبط.",
    en: "Agent mode",
    enBody: "Multi-step tasks: it plans, uses the tools it actually has, and tells you what it did.",
  },
  {
    icon: "bulb-outline",
    ar: "مهارات",
    arBody: "مهارات جاهزة للكتابة والتحليل والتلخيص، وبتزيد مع كل تحديث.",
    en: "Skills",
    enBody: "Ready-made skills for writing, analysis and summarising, and more with each release.",
  },
  {
    icon: "folder-open-outline",
    ar: "مشاريع وذاكرة",
    arBody: "شغلك ومحادثاتك في مكان واحد، والمساعد بيفتكر اللي قلتله عليه.",
    en: "Projects and memory",
    enBody: "Your work and conversations in one place, and it remembers what you told it.",
  },
  {
    icon: "color-wand-outline",
    ar: "استوديو الصور",
    arBody: "توليد وتعديل الصور جوه التطبيق، من غير أدوات تانية.",
    en: "Image studio",
    enBody: "Generate and edit images inside the app, without another tool.",
  },
  {
    icon: "link-outline",
    ar: "تكاملات",
    arBody: "جيميل، كالندر، درايف وجيتهاب: يقرأ لما تسمح، ويسأل قبل أي حاجة بتتغير.",
    en: "Integrations",
    enBody: "Gmail, Calendar, Drive and GitHub: it reads when you allow it and asks before changing anything.",
  },
];

const STEPS: { ar: string; arBody: string; en: string; enBody: string }[] = [
  { ar: "١. اعمل حساب", arBody: "بريد وكلمة مرور، أو بحساب Google.", en: "1. Create an account", enBody: "Email and password, or with Google." },
  { ar: "٢. اكتب اسمك", arBody: "الاسم اللي عايز المساعد ينادي بيه، وأي حاجة تحب يفتكرها.", en: "2. Write your name", enBody: "The name you want to be called, and anything you want it to remember." },
  { ar: "٣. ابدأ", arBody: "من أول رسالة هيكلمك كواحد يعرفك، مش كغريب.", en: "3. Start", enBody: "From the first message it talks to you like someone who knows you, not a stranger." },
];

const FAQ: { ar: string; arBody: string; en: string; enBody: string }[] = [
  {
    ar: "المساعد بيعرف عني إيه؟",
    arBody: "الاسم اللي إنت كتبته، والحقائق اللي إنت كتبتها بنفسك على صفحة حسابك. مش بيستنتج حاجة من إيميلك ولا من كلامك.",
    en: "What does it know about me?",
    enBody: "The name you wrote and the facts you typed on your account page. It does not infer anything from your email address or your messages.",
  },
  {
    ar: "أقدر أمسح اللي فاكره عني؟",
    arBody: "أيوه. من صفحة حسابك تقدر تشوف وتمسح أي حقيقة، ومن صفحة الذاكرة تمسح أي ذكرى محفوظة.",
    en: "Can I delete what it remembers?",
    enBody: "Yes. Your account page lists the facts and lets you remove any of them, and the memory page lets you delete saved memories.",
  },
  {
    ar: "بياناتي بتوصل لحد تاني؟",
    arBody: "لا. كل حساب بيقرأ بياناته بس، والمساعد بيتبني لكل حساب لوحده.",
    en: "Does my information reach anyone else?",
    enBody: "No. Each account reads only its own records, and the assistant's context is built per account.",
  },
  {
    ar: "بيشتغل على الموبايل؟",
    arBody: "أيوه، أندرويد وiOS، وكذلك من المتصفح على الويب.",
    en: "Does it work on my phone?",
    enBody: "Yes, on Android and iOS, and in the browser on the web.",
  },
];

export function LandingScreen() {
  const router = useRouter();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const styles = useMemo(() => createStyles(colors, isArabic, wide), [colors, isArabic, wide]);

  const startSignup = () => router.push("/login?mode=register");
  const startLogin = () => router.push("/login");

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View style={styles.brandLockup}>
            <AppLogo size={34} />
            <Text style={styles.brand}>Solina</Text>
          </View>
          <View style={styles.topActions}>
            <Pressable onPress={startLogin} accessibilityRole="button" style={styles.ghostButton}>
              <Text style={styles.ghostButtonText}>{isArabic ? "تسجيل الدخول" : "Sign in"}</Text>
            </Pressable>
            <Pressable onPress={startSignup} accessibilityRole="button" style={styles.primaryButtonSmall}>
              <Text style={styles.primaryButtonText}>{isArabic ? "ابدأ الآن" : "Get started"}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.hero}>
          <View style={styles.badge}>
            <Ionicons name="sparkles" size={13} color={colors.textSecondary} />
            <Text style={styles.badgeText}>{isArabic ? "مساعد ذكي واحد، بيفضل معاك" : "One assistant, that stays with you"}</Text>
          </View>
          <Text style={styles.heroTitle}>
            {isArabic ? "مساعد بيعرفك، ويكلمك باسمك" : "An assistant that knows you, and calls you by name"}
          </Text>
          <Text style={styles.heroBody}>
            {isArabic
              ? "Solina مساعد ذكي بيتكلم معاك بالعامية اللي بتتكلمها، بيفتكر اللي إنت كتبته عنه بنفسك، وبيستخدمه من أول رسالة. من غير ما تخمّن أو تشرح نفسك كل مرة."
              : "Solina talks in the language you actually use, remembers what you wrote about yourself, and uses it from the first message. No guessing, no repeating yourself."}
          </Text>
          <View style={styles.heroActions}>
            <Pressable onPress={startLogin} accessibilityRole="button" style={styles.primaryButton}>
              <Text style={styles.primaryButtonText}>{isArabic ? "ادخل بحسابك" : "Sign in to your account"}</Text>
              <Ionicons name={isArabic ? "arrow-back" : "arrow-forward"} size={17} color={colors.onPrimary} />
            </Pressable>
          </View>
          <Text style={styles.heroNote}>
            {isArabic
              ? "سولينا بالدعوة بس: لو معاك رابط دعوة، افتحه وهو يدخلك بنفس حساب Google على طول."
              : "Solina is invite-only: if you have an invite link, open it and it signs you in with your Google account."}
          </Text>
          <Text style={styles.heroNote}>
            {isArabic ? "بياناتك على حسابك، والمساعد بيشوف بيانات حسابك بس." : "Your details live on your account, and the assistant reads only your own."}
          </Text>
        </View>

        <View style={styles.chatPreview}>
          <View style={styles.chatRow}>
            <View style={styles.chatAvatar}><Text style={styles.chatAvatarText}>S</Text></View>
            <View style={styles.chatBubble}>
              <Text style={styles.chatBubbleText}>
                {isArabic ? "أهلًا سمسم، عايز نبدأ بإيه النهاردة؟" : "Welcome back, Semsem. Where should we start today?"}
              </Text>
            </View>
          </View>
          <View style={[styles.chatRow, styles.chatRowUser]}>
            <View style={[styles.chatBubble, styles.chatBubbleUser]}>
              <Text style={[styles.chatBubbleText, styles.chatBubbleUserText]}>
                {isArabic ? "لخصلي آخر ٣ إيميلات من الشغل" : "Summarise my last 3 work emails"}
              </Text>
            </View>
          </View>
          <Text style={styles.chatCaption}>
            {isArabic ? "مثال: اسم من حسابك، مش تخمين من بريدك." : "Example: the name from your account, not a guess from your email."}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>{isArabic ? "بيعمل إيه" : "What it does"}</Text>
        <View style={styles.grid}>
          {FEATURES.map((feature) => (
            <View key={feature.ar} style={styles.card}>
              <View style={styles.cardIcon}><Ionicons name={feature.icon} size={19} color={colors.textPrimary} /></View>
              <Text style={styles.cardTitle}>{isArabic ? feature.ar : feature.en}</Text>
              <Text style={styles.cardBody}>{isArabic ? feature.arBody : feature.enBody}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>{isArabic ? "إزاي بيبدأ" : "How it starts"}</Text>
        <View style={styles.grid}>
          {STEPS.map((step) => (
            <View key={step.ar} style={styles.card}>
              <Text style={styles.cardTitle}>{isArabic ? step.ar : step.en}</Text>
              <Text style={styles.cardBody}>{isArabic ? step.arBody : step.enBody}</Text>
            </View>
          ))}
        </View>

        <View style={styles.memorySection}>
          <Text style={styles.sectionTitle}>{isArabic ? "اللي المساعد فاكره عنك" : "What the assistant remembers"}</Text>
          <Text style={styles.sectionBody}>
            {isArabic
              ? "اسمك، والحقائق اللي إنت كتبتها بنفسك. كلها ظاهرة في صفحة حسابك، وتقدر تعدّلها أو تمسحها في أي وقت. مفيش ملف بيتكتب عنك من وراك."
              : "Your name, and the facts you typed yourself. They are all visible on your account page, and you can edit or delete any of them at any time. Nothing is written about you behind your back."}
          </Text>
          <View style={styles.memoryRows}>
            <View style={styles.memoryRow}>
              <Ionicons name="person-outline" size={17} color={colors.textSecondary} />
              <Text style={styles.memoryRowText}>{isArabic ? "الاسم اللي بينادي بيه" : "The name it calls you"}</Text>
              <Text style={styles.memoryRowValue}>{isArabic ? "من حسابك" : "from your account"}</Text>
            </View>
            <View style={styles.memoryRow}>
              <Ionicons name="bookmark-outline" size={17} color={colors.textSecondary} />
              <Text style={styles.memoryRowText}>{isArabic ? "حقائق كتبتها بنفسك" : "Facts you wrote"}</Text>
              <Text style={styles.memoryRowValue}>{isArabic ? "تقدر تمسحها" : "you can delete them"}</Text>
            </View>
            <View style={styles.memoryRow}>
              <Ionicons name="lock-closed-outline" size={17} color={colors.textSecondary} />
              <Text style={styles.memoryRowText}>{isArabic ? "بينات حد تاني" : "Another account's details"}</Text>
              <Text style={styles.memoryRowValue}>{isArabic ? "مش بتوصلك" : "never reach you"}</Text>
            </View>
          </View>
        </View>

        <Text style={styles.sectionTitle}>{isArabic ? "أسئلة شائعة" : "Questions"}</Text>
        <View style={styles.faq}>
          {FAQ.map((item) => (
            <View key={item.ar} style={styles.faqItem}>
              <Text style={styles.faqQuestion}>{isArabic ? item.ar : item.en}</Text>
              <Text style={styles.faqAnswer}>{isArabic ? item.arBody : item.enBody}</Text>
            </View>
          ))}
        </View>

        <View style={styles.footerCta}>
          <Text style={styles.footerCtaTitle}>{isArabic ? "عندك دعوة؟" : "Have an invite?"}</Text>
          <Text style={styles.footerCtaBody}>
            {isArabic ? "افتح رابط الدعوة اللي وصلك، وهو يدخلك بحسابك على طول. مفيش تسجيل مفتوح." : "Open the invite link you were sent and it signs you in. There is no open signup."}
          </Text>
          <Pressable onPress={startLogin} accessibilityRole="button" style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>{isArabic ? "ادخل بحسابك" : "Sign in to your account"}</Text>
          </Pressable>
        </View>

        <View style={styles.footer}>
          <View style={styles.brandLockup}>
            <AppLogo size={24} />
            <Text style={styles.footerBrand}>Solina</Text>
          </View>
          <Pressable onPress={startLogin} accessibilityRole="button">
            <Text style={styles.footerLink}>{isArabic ? "تسجيل الدخول" : "Sign in"}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean, wide: boolean) {
  const align = isArabic ? "right" : "left";
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 40, maxWidth: 1120, width: "100%", alignSelf: "center", gap: 26 },
    topBar: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
    brandLockup: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 8 },
    brand: { color: colors.textPrimary, fontSize: 20, fontWeight: "900", letterSpacing: 1.5 },
    topActions: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 8 },
    ghostButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10 },
    ghostButtonText: { color: colors.textSecondary, fontSize: 13, fontWeight: "700" },
    primaryButtonSmall: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.primary },
    primaryButton: { minHeight: 48, paddingHorizontal: 20, borderRadius: 12, backgroundColor: colors.primary, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: 8 },
    primaryButtonText: { color: colors.onPrimary, fontSize: 14, fontWeight: "800" },
    secondaryButton: { minHeight: 48, paddingHorizontal: 20, borderRadius: 12, borderWidth: 1, borderColor: colors.divider, alignItems: "center", justifyContent: "center" },
    secondaryButtonText: { color: colors.textPrimary, fontSize: 14, fontWeight: "700" },
    hero: { gap: 16, paddingTop: 14 },
    badge: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface },
    badgeText: { color: colors.textSecondary, fontSize: 11, fontWeight: "700" },
    heroTitle: { color: colors.textPrimary, fontSize: wide ? 44 : 29, fontWeight: "900", lineHeight: wide ? 58 : 40, textAlign: align },
    heroBody: { color: colors.textSecondary, fontSize: wide ? 16 : 14, lineHeight: wide ? 28 : 24, textAlign: align, maxWidth: 760 },
    heroActions: { flexDirection: wide ? (isArabic ? "row-reverse" : "row") : "column", gap: 10, alignItems: wide ? "center" : "stretch", justifyContent: isArabic ? "flex-end" : "flex-start" },
    heroNote: { color: colors.textMuted, fontSize: 11, textAlign: align },
    chatPreview: { gap: 9, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface, maxWidth: 620, alignSelf: "flex-start", width: "100%" },
    chatRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
    chatRowUser: { justifyContent: isArabic ? "flex-start" : "flex-end", flexDirection: isArabic ? "row-reverse" : "row" },
    chatAvatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center" },
    chatAvatarText: { color: colors.textPrimary, fontSize: 12, fontWeight: "800" },
    chatBubble: { maxWidth: "82%", paddingHorizontal: 13, paddingVertical: 10, borderRadius: 14, backgroundColor: colors.surfaceElevated },
    chatBubbleUser: { backgroundColor: colors.primary },
    chatBubbleText: { color: colors.textPrimary, fontSize: 13, lineHeight: 21, textAlign: align },
    chatBubbleUserText: { color: colors.onPrimary, textAlign: align },
    chatCaption: { color: colors.textMuted, fontSize: 10, textAlign: align },
    sectionTitle: { color: colors.textPrimary, fontSize: wide ? 22 : 18, fontWeight: "900", textAlign: align, marginTop: 4 },
    sectionBody: { color: colors.textSecondary, fontSize: 13, lineHeight: 22, textAlign: align },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    card: { flexGrow: 1, flexBasis: wide ? "31%" : "46%", minWidth: 240, alignItems: isArabic ? "flex-end" : "flex-start", padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface, gap: 8 },
    cardIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center" },
    cardTitle: { color: colors.textPrimary, fontSize: 14, fontWeight: "800", textAlign: align },
    cardBody: { color: colors.textSecondary, fontSize: 12, lineHeight: 20, textAlign: align },
    memorySection: { gap: 12, padding: 18, borderRadius: 18, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface },
    memoryRows: { gap: 8 },
    memoryRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.divider },
    memoryRowText: { flex: 1, color: colors.textPrimary, fontSize: 13, textAlign: align },
    memoryRowValue: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
    faq: { gap: 10 },
    faqItem: { padding: 15, borderRadius: 14, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface, gap: 6 },
    faqQuestion: { color: colors.textPrimary, fontSize: 13, fontWeight: "800", textAlign: align },
    faqAnswer: { color: colors.textSecondary, fontSize: 12, lineHeight: 20, textAlign: align },
    footerCta: { alignItems: "center", gap: 10, padding: 24, borderRadius: 18, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface },
    footerCtaTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: "900", textAlign: "center" },
    footerCtaBody: { color: colors.textSecondary, fontSize: 12, lineHeight: 20, textAlign: "center", maxWidth: 520 },
    footer: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.divider },
    footerBrand: { color: colors.textSecondary, fontSize: 13, fontWeight: "800", letterSpacing: 1 },
    footerLink: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  });
}
