import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";
import { mintTelegramHandoff, openTelegramChat, readTelegramLink, type TelegramLinkState } from "../settings/telegram-link";

/**
 * The one tap after signup: a person who just made an account should not have to find the bot
 * themselves. The card asks the bot function for a single-use code with the session they already
 * hold, opens Telegram on it, and the bot binds that chat to that account. An account that is
 * already bound gets the conversation instead of a second code.
 */
export function TalkToBotCard() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { show } = useToast();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [link, setLink] = useState<TelegramLinkState>({ linked: false, username: null, firstName: null, linkedAt: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setLink(await readTelegramLink());
    } catch {
      setLink({ linked: false, username: null, firstName: null, linkedAt: null });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const handlePress = async () => {
    if (busy || loading) return;
    setBusy(true);
    try {
      if (link.linked) {
        await openTelegramChat();
        return;
      }
      const outcome = await mintTelegramHandoff();
      if (outcome.kind === "opened") {
        show(isArabic ? "فتحنا تليجرام. اضغط ابدأ والبوت هيربط الحساب." : "Telegram is open. Tap Start and the bot links the account.", "success");
      } else if (outcome.kind === "rate_limited") {
        show(
          outcome.retryAfterMinutes
            ? (isArabic ? `محاولات كتير في وقت قصير. جرّب تاني بعد ${outcome.retryAfterMinutes} دقيقة.` : `Too many attempts. Try again in ${outcome.retryAfterMinutes} minutes.`)
            : (isArabic ? "محاولات كتير في وقت قصير. جرّب تاني بعد شوية." : "Too many attempts in a short time. Try again shortly."),
          "error",
        );
      } else {
        show(isArabic ? "تعذر فتح البوت دلوقتي. جرّب تاني." : "Could not open the bot right now. Try again.", "error");
      }
    } catch {
      show(isArabic ? "تعذر الاتصال بالبوت دلوقتي. جرّب تاني." : "Could not reach the bot right now. Try again.", "error");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;

  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {link.linked
            ? (isArabic ? "البوت مربوط بحسابك" : "The bot is linked to your account")
            : (isArabic ? "اتكلم مع البوت من تليجرام" : "Talk to the bot on Telegram")}
        </Text>
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          {link.linked
            ? (isArabic
              ? `أي رسالة تبعتها هناك تروح لنفس الحساب ده${link.username ? ` (${link.username})` : ""}.`
              : `Messages there reach this same account${link.username ? ` (${link.username})` : ""}.`)
            : (isArabic
              ? "ضغطة واحدة، والبوت يتربط بالحساب ده تلقائيًا، وتكمل شات عادي."
              : "One tap links the bot to this account automatically, then you just chat.")}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={link.linked ? (isArabic ? "افتح شات البوت" : "Open the bot chat") : (isArabic ? "اتكلم مع البوت" : "Talk to the bot")}
        onPress={() => void handlePress()}
        disabled={busy}
        style={[styles.button, busy && styles.buttonBusy]}
      >
        {busy
          ? <ActivityIndicator color={colors.onPrimary} />
          : <Text style={[styles.buttonText, { color: colors.onPrimary }]}>
            {link.linked ? (isArabic ? "افتح الشات" : "Open the chat") : (isArabic ? "اتكلم مع البوت" : "Talk to the bot")}
          </Text>}
        {!busy && <Ionicons name="paper-plane-outline" size={16} color={colors.onPrimary} />}
      </Pressable>
    </View>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) { return StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 14, padding: 16, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, gap: 12 },
  copy: { gap: 6, alignItems: isArabic ? "flex-end" : "flex-start" },
  title: { fontSize: 15, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  note: { fontSize: 12.5, lineHeight: 20, textAlign: isArabic ? "right" : "left" },
  button: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, borderRadius: 12, backgroundColor: colors.primary },
  buttonBusy: { opacity: 0.65 },
  buttonText: { fontWeight: "700", fontSize: 14 },
}); }
