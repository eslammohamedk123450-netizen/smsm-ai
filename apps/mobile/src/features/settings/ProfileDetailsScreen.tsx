import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { useToast } from "../../components/ui/Toast";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";
import { supabase } from "../../lib/supabase/client";
import { resolveAccountName } from "./display-name";
import { describeProfileSaveOutcome } from "./profile-save-outcome";
import { addUserFact, deleteUserFact, listUserFacts, MAX_USER_FACTS, USER_FACT_MAX_LENGTH, type UserFact } from "./user-facts";
import { integrationService, type ToolkitStatus } from "../integrations/integration-service";
import { connectResultMessage, connectRowAction, connectRowStateLabel, FAMILY_FOR_TOOLKIT, familyCountLabel } from "../integrations/connect-flow";
import { loadSkillsCatalog } from "./skills-catalog";
import { ServiceIcon } from "../../components/ui/ServiceIcon";
import { mintTelegramHandoff, openTelegramChat, readTelegramLink, unlinkTelegram, type TelegramLinkState } from "./telegram-link";
import { describeConnectionsFailure } from "./connections-status";
import { vaultServiceRow } from "./vault-rows";
import { vaultService, type VaultEntry } from "../vault/vault-service";
import { humanMessage } from "../../lib/errors/human-message";

const TOOLKIT_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  gmail: "mail-outline",
  googlecalendar: "calendar-outline",
  googledrive: "cloud-outline",
  github: "logo-github",
};

/** The services this app can connect. Used when the status call fails, so the screen shows what is
 *  available to connect instead of claiming there is nothing at all. */
const TOOLKIT_LABELS: Record<string, string> = {
  gmail: "Gmail",
  googlecalendar: "Google Calendar",
  googledrive: "Google Drive",
  github: "GitHub",
};

/** The row names what the person is connecting, in the language the screen is in. */
const TOOLKIT_NAMES: Record<string, { ar: string; en: string }> = {
  gmail: { ar: "جيميل", en: "Gmail" },
  googlecalendar: { ar: "التقويم", en: "Calendar" },
  googledrive: { ar: "الملفات", en: "Drive" },
  github: { ar: "GitHub", en: "GitHub" },
};

function toolkitName(toolkit: string, isArabic: boolean): string {
  const names = TOOLKIT_NAMES[toolkit];
  return names ? names[isArabic ? "ar" : "en"] : toolkit;
}

const KNOWN_TOOLKITS: ToolkitStatus[] = (["gmail", "googlecalendar", "googledrive", "github"] as const).map((toolkit) => ({
  toolkit,
  label: TOOLKIT_LABELS[toolkit] ?? toolkit,
  accountId: null,
  connected: false,
  accountExists: false,
  disabled: false,
  updatedAt: null,
}));

/** Every service this account keeps a key for, or null when the vault cannot be read. Presence
 *  only: the list RPC never returns a value. */
async function listVaultEntries(): Promise<VaultEntry[] | null> {
  try {
    return await vaultService.list();
  } catch {
    return null;
  }
}

export default function ProfileDetailsScreen() {
  const { user, profileFullName, logout } = useAuth();
  const router = useRouter();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { show } = useToast();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [nameEditVisible, setNameEditVisible] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [logoutVisible, setLogoutVisible] = useState(false);
  const [deleteRequestVisible, setDeleteRequestVisible] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [facts, setFacts] = useState<UserFact[]>([]);
  const [factsLoading, setFactsLoading] = useState(true);
  const [factsError, setFactsError] = useState<string | null>(null);
  const [factDraft, setFactDraft] = useState("");
  const [savingFact, setSavingFact] = useState(false);
  const [connections, setConnections] = useState<ToolkitStatus[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [connectionsFailure, setConnectionsFailure] = useState<{ cause: unknown } | null>(null);
  const [connectingToolkit, setConnectingToolkit] = useState<ToolkitStatus["toolkit"] | null>(null);
  const [familyCounts, setFamilyCounts] = useState<Record<string, { available: number; total: number }>>({});
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[] | null>(null);
  const [telegram, setTelegram] = useState<TelegramLinkState>({ linked: false, username: null, firstName: null, linkedAt: null });
  const [telegramLoading, setTelegramLoading] = useState(true);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const name = resolveAccountName(user?.user_metadata?.full_name, profileFullName) ?? "Solina";
  const connectionsError = connectionsFailure ? describeConnectionsFailure(connectionsFailure.cause, isArabic) : null;
  const avatarUrl = typeof user?.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : null;

  // What the assistant remembers is exactly this list plus the account name, so
  // this screen is the place to see it and take any of it back.
  const loadFacts = useCallback(async () => {
    if (!user?.id) {
      setFacts([]);
      setFactsLoading(false);
      return;
    }
    setFactsLoading(true);
    try {
      setFacts(await listUserFacts(user.id));
      setFactsError(null);
    } catch {
      setFactsError(isArabic ? "تعذر تحميل اللي المساعد فاكره دلوقتي." : "Could not load what the assistant remembers right now.");
    } finally {
      setFactsLoading(false);
    }
  }, [user?.id, isArabic]);

  useEffect(() => { void loadFacts(); }, [loadFacts]);

  // How many of each family's skills answer right now. Best effort and never blocking: a row still
  // says connected or not without it, and the count is what shows the connection doing something.
  const loadFamilyCounts = useCallback(async () => {
    try {
      const view = await loadSkillsCatalog();
      const next: Record<string, { available: number; total: number }> = {};
      for (const family of view.families) next[family.key] = { available: family.available, total: family.total };
      setFamilyCounts(next);
    } catch {
      setFamilyCounts({});
    }
  }, []);

  useEffect(() => { void loadFamilyCounts(); }, [loadFamilyCounts]);

  // One tap on a row starts that service's own connection flow. The sentence afterwards comes from
  // the account status, not from the browser: a closed window and a finished link are told apart by
  // fact, and nothing is claimed connected until the server says it is.
  const connectToolkit = async (toolkit: ToolkitStatus["toolkit"]) => {
    if (connectingToolkit) return;
    setConnectingToolkit(toolkit);
    try {
      const attempt = await integrationService.openConnectFlow(toolkit);
      if (attempt.kind === "redirecting") return;
      const status = await integrationService.getStatus();
      setConnections(status.toolkits.length > 0 ? status.toolkits : KNOWN_TOOLKITS);
      setConnectionsFailure(null);
      const outcome = connectResultMessage(attempt.connected, toolkitName(toolkit, isArabic), isArabic);
      show(outcome.message, outcome.tone);
      void loadFamilyCounts();
    } catch (cause) {
      show(humanMessage(cause, isArabic, isArabic ? "تعذّر بدء الربط دلوقتي." : "Could not start the connection right now."), "error");
    } finally {
      setConnectingToolkit(null);
    }
  };

  // The account screen shows what is actually attached to this account: the connector toolkits and
  // how many service slots the vault holds. No placeholder rows: an unconnected service says so.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const status = await integrationService.getStatus();
        if (!cancelled) {
          setConnections(status.toolkits.length > 0 ? status.toolkits : KNOWN_TOOLKITS);
          setConnectionsFailure(null);
        }
      } catch (cause) {
        // A failed status check is not "nothing to connect": show the services this app can connect,
        // marked not connected, and say which check failed so the person is not misled. The line only
        // appears on a real failure, and it names the cause instead of apologising.
        if (!cancelled) {
          setConnections(KNOWN_TOOLKITS);
          setConnectionsFailure({ cause });
        }
      } finally {
        if (!cancelled) setConnectionsLoading(false);
      }
      try {
        const entries = await listVaultEntries();
        if (!cancelled) setVaultEntries(entries);
      } catch {
        if (!cancelled) setVaultEntries(null);
      }
      try {
        const link = await readTelegramLink();
        if (!cancelled) setTelegram(link);
      } catch {
        if (!cancelled) setTelegram({ linked: false, username: null, firstName: null, linkedAt: null });
      } finally {
        if (!cancelled) setTelegramLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // One tap: the app asks the bot function for a single-use code and opens Telegram on it, so the
  // person types nothing and the bot binds the account itself. When the account is already bound,
  // the same row offers to unlink instead of minting another code.
  const handleTelegramRow = async () => {
    if (telegramBusy || telegramLoading) return;
    setTelegramBusy(true);
    try {
      if (telegram.linked) {
        // Already bound: the tap takes the person to the conversation, it does not mint another code.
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
      setTelegramBusy(false);
    }
  };

  const handleTelegramUnlink = async () => {
    if (telegramBusy || telegramLoading || !telegram.linked) return;
    setTelegramBusy(true);
    try {
      await unlinkTelegram();
      setTelegram({ linked: false, username: null, firstName: null, linkedAt: null });
      show(isArabic ? "فكينا ربط تليجرام." : "Telegram is unlinked.", "success");
    } catch {
      show(isArabic ? "تعذر فك الربط دلوقتي." : "Could not unlink right now.", "error");
    } finally {
      setTelegramBusy(false);
    }
  };

  const factsErrorMessage = (cause: unknown) => {
    const message = humanMessage(cause, isArabic, "");
    if (/does not exist|schema cache|relation|permission denied|row-level security|not found/i.test(message)) {
      return isArabic
        ? "تخزين اللي المساعد فاكره لسه مش مفعّل على السيرفر. جرّب تاني بعد ما يتفعّل."
        : "Assistant memory storage is not enabled on the server yet. Try again once it is.";
    }
    return isArabic ? "تعذر الحفظ. حاول مرة أخرى." : "Could not save that. Try again.";
  };

  const saveFact = async () => {
    if (!user?.id || savingFact) return;
    const draft = factDraft.trim();
    if (!draft) return;
    setSavingFact(true);
    try {
      const saved = await addUserFact(user.id, draft);
      setFacts((current) => [...current, saved]);
      setFactDraft("");
      setFactsError(null);
      show(isArabic ? "المساعد هيفتكرها من دلوقتي." : "The assistant will remember that.", "success");
    } catch (cause) {
      setFactsError(factsErrorMessage(cause));
    } finally {
      setSavingFact(false);
    }
  };

  const removeFact = async (factId: string) => {
    if (!user?.id) return;
    const previous = facts;
    setFacts((current) => current.filter((fact) => fact.id !== factId));
    try {
      await deleteUserFact(user.id, factId);
      setFactsError(null);
    } catch (cause) {
      setFacts(previous);
      setFactsError(factsErrorMessage(cause));
    }
  };

  const saveProfileName = async () => {
    const nextName = nameDraft.trim();
    if (!nextName || nextName.length > 80) {
      show(isArabic ? "اكتب اسمًا من حرف إلى 80 حرفًا." : "Enter a name between 1 and 80 characters.", "error");
      return;
    }
    setSavingName(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({ data: { full_name: nextName } });
      // The profile-record sync only runs once the account name itself was saved,
      // and its failure is reported as a sync problem rather than a failed rename.
      const profileResult = authError
        ? null
        : await supabase.rpc("suly_upsert_my_profile", {
          p_email: null,
          p_full_name: nextName,
          p_avatar_url: null,
        });
      const outcome = describeProfileSaveOutcome({ authError, profileError: profileResult?.error ?? null, isArabic });
      if (outcome.tone !== "error") setNameEditVisible(false);
      show(outcome.message, outcome.tone === "success" ? "success" : outcome.tone === "warning" ? "info" : "error");
    } catch {
      show(isArabic ? "تعذر تحديث الاسم. حاول مرة أخرى." : "Could not update your name. Try again.", "error");
    } finally {
      setSavingName(false);
    }
  };

  const copyUserId = async () => {
    if (!user?.id) return;
    try {
      await Clipboard.setStringAsync(user.id);
      show(isArabic ? "تم نسخ معرف المستخدم." : "User ID copied.", "success");
    } catch {
      show(isArabic ? "تعذر نسخ المعرف." : "Could not copy the ID.", "error");
    }
  };

  const doLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      router.replace("/(auth)/login");
    } catch {
      show(isArabic ? "تعذر تسجيل الخروج. حاول مرة أخرى." : "Sign out failed. Try again.", "error");
    } finally {
      setLoggingOut(false);
      setLogoutVisible(false);
    }
  };

  const continueDeletionRequest = () => {
    setDeleteRequestVisible(false);
    router.push({ pathname: "/(protected)/support", params: { request: "account_deletion" } });
  };

  return (
    <>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={[styles.header, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <Pressable onPress={() => router.back()} style={styles.back} accessibilityRole="button" accessibilityLabel={isArabic ? "رجوع" : "Back"}>
            <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={20} color={colors.textPrimary} />
          </Pressable>
          <Text style={styles.heading}>{isArabic ? "تفاصيل الملف الشخصي" : "Profile details"}</Text>
        </View>

        <View style={[styles.profileCard, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <View style={styles.avatar}>
            {avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.avatarImage} /> : <Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text>}
          </View>
          <View style={[styles.profileCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
            <Text style={styles.name}>{name}</Text>
            <Text style={styles.email}>{user?.email ?? "—"}</Text>
          </View>
        </View>
        <Pressable onPress={() => { setNameDraft(name); setNameEditVisible(true); }} style={styles.editNameButton} accessibilityRole="button">
          <Text style={styles.editNameText}>{isArabic ? "تعديل الاسم" : "Edit name"}</Text>
          <Ionicons name="create-outline" size={17} color={colors.primary} />
        </Pressable>

        <Text style={styles.section}>{isArabic ? "الكونتات اللي إنت عايزها" : "Accounts you want"}</Text>
        <View style={styles.listCard}>
          {connectionsLoading ? (
            <View style={styles.knowledgeState}><ActivityIndicator size="small" color={colors.primary} /><Text style={styles.knowledgeStateText}>{isArabic ? "بنفحص الاتصالات…" : "Checking connections…"}</Text></View>
          ) : null}
          {!connectionsLoading && connections.length === 0 ? (
            <Text style={styles.knowledgeEmpty}>{isArabic ? "مفيش اتصالات متاحة دلوقتي." : "No connectable accounts right now."}</Text>
          ) : null}
          {connectionsError ? (
            <Text style={styles.knowledgeError}>{connectionsError}</Text>
          ) : null}
          {connections.map((toolkit, index) => {
            const count = familyCounts[FAMILY_FOR_TOOLKIT[toolkit.toolkit] ?? ""];
            const busy = connectingToolkit === toolkit.toolkit;
            return (
            <Pressable
              key={toolkit.toolkit}
              // A row that is not connected connects on the tap itself; a connected row opens the
              // screen where it can be disconnected.
              onPress={() => { if (connectRowAction(toolkit.connected) === "manage") router.push("/integrations" as never); else void connectToolkit(toolkit.toolkit); }}
              disabled={connectingToolkit !== null}
              style={[styles.accountRow, index > 0 && styles.accountRowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]}
              accessibilityRole="button"
              accessibilityLabel={`${toolkitName(toolkit.toolkit, isArabic)} ${toolkit.connected ? (isArabic ? "متصل" : "connected") : (isArabic ? "غير متصل، اضغط للربط" : "not connected, tap to connect")}`}
            >
              <ServiceIcon brand={toolkit.toolkit} />
              <View style={[styles.accountCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
                <Text style={styles.accountName}>{toolkitName(toolkit.toolkit, isArabic)}</Text>
                <Text style={styles.accountState}>
                  {connectRowStateLabel({ connected: toolkit.connected, busy, isArabic })}
                </Text>
              </View>
              {count ? (
                <Text style={styles.accountCount}>{familyCountLabel(count.available, count.total)}</Text>
              ) : null}
              {busy
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={17} color={colors.textMuted} />}
            </Pressable>
            );
          })}
          <Text style={styles.connectionNote}>
            {isArabic
              ? "الرقم اللي جنب كل خدمة هو عدد المهارات اللي بترد منها دلوقتي. مهارات جيميل بتظهر في القائمة قبل الربط، لكنها بتنفّذ بعد ما تربط صندوقك: الرقم مش دليل على إنه مربوط."
              : "The number beside each service is how many of its skills answer right now. Gmail's skills are listed before you link anything, but they only run once your mailbox is linked: the number is not evidence that it is."}
          </Text>
        </View>

        <Text style={styles.section}>{isArabic ? "تواصل مع البوت" : "Talk to the bot"}</Text>
        <Pressable onPress={() => void handleTelegramRow()} disabled={telegramBusy || telegramLoading} style={[styles.infoRow, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button" accessibilityLabel={isArabic ? "ربط تليجرام" : "Telegram link"}>
          <ServiceIcon brand="telegram" />
          <View style={[styles.infoCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}> 
            <Text style={styles.infoValue}>
              {telegram.linked
                ? (isArabic ? "تليجرام مربوط — افتح الشات" : "Telegram connected — open the chat")
                : (isArabic ? "اتكلم مع البوت" : "Talk to the bot")}
            </Text>
            <Text style={styles.infoHint}>
              {telegramLoading
                ? (isArabic ? "بنشوف حالة الربط…" : "Checking the link…")
                : telegram.linked
                  ? (isArabic ? "اضغط لفك الربط. البوت مش هيعرفك بعدها." : "Tap to unlink. The bot stops recognising you after that.")
                  : (isArabic ? "بضغطة واحدة: بنفتح البوت، وهو يربط الحساب لوحده." : "One tap: we open the bot and it binds the account itself.")}
            </Text>
          </View>
          {telegramBusy || telegramLoading
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Ionicons name={telegram.linked ? "close-circle-outline" : (isArabic ? "chevron-back" : "chevron-forward")} size={19} color={colors.textMuted} />}
        </Pressable>

        <Text style={styles.section}>{isArabic ? "معلومات الحساب" : "Account details"}</Text>
        <View style={styles.listCard}>
          <Pressable onPress={() => { setNameDraft(name); setNameEditVisible(true); }} style={[styles.accountRow, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button">
            <View style={[styles.accountCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
              <Text style={styles.accountName}>{isArabic ? "الاسم" : "Name"}</Text>
              <Text style={styles.accountState}>{name}</Text>
            </View>
            <Ionicons name="create-outline" size={17} color={colors.textMuted} />
          </Pressable>
          <Pressable onPress={() => router.push("/settings" as never)} style={[styles.accountRow, styles.accountRowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button">
            <View style={[styles.accountCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
              <Text style={styles.accountName}>{isArabic ? "الإعدادات" : "Settings"}</Text>
            </View>
            <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={17} color={colors.textMuted} />
          </Pressable>
        </View>

        <Text style={styles.section}>
          {isArabic ? "تسجيلات الدخول" : "Logins"}
          {vaultEntries && vaultEntries.length > 0 ? (isArabic ? ` · ${vaultEntries.length} خدمة` : ` · ${vaultEntries.length} services`) : ""}
        </Text>
        <View style={styles.listCard}>
          {vaultEntries === null ? (
            <Text style={styles.knowledgeEmpty}>{isArabic ? "تعذر تحميل الخزنة دلوقتي." : "Could not load the vault right now."}</Text>
          ) : null}
          {vaultEntries && vaultEntries.length === 0 ? (
            <Text style={styles.knowledgeEmpty}>{isArabic ? "مفيش مفاتيح محفوظة في الخزنة لسه." : "No saved keys in the vault yet."}</Text>
          ) : null}
          {(vaultEntries ?? []).map((entry, index) => {
            const row = vaultServiceRow(entry);
            return (
              <Pressable
                key={entry.slotKey}
                onPress={() => router.push("/vault" as never)}
                style={[styles.accountRow, index > 0 && styles.accountRowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]}
                accessibilityRole="button"
              >
                <ServiceIcon brand={row.brand} />
                <View style={[styles.accountCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
                  <Text style={styles.accountName}>{row.service}</Text>
                  <Text style={styles.accountState}>{row.account ?? (isArabic ? "محفوظ" : "Saved")}</Text>
                </View>
                <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={17} color={colors.textMuted} />
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => router.push("/vault" as never)}
            style={[styles.accountRow, (vaultEntries?.length ?? 0) > 0 && styles.accountRowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]}
            accessibilityRole="button"
          >
            <ServiceIcon brand="key" />
            <View style={[styles.accountCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
              <Text style={styles.accountName}>{isArabic ? "إدارة الخزنة" : "Manage the vault"}</Text>
              <Text style={styles.accountState}>{isArabic ? "إضافة مفتاح أو سحبه" : "Add a key or take one back"}</Text>
            </View>
            <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={17} color={colors.textMuted} />
          </Pressable>
        </View>

        <Text style={styles.section}>{isArabic ? "اللي المساعد فاكره عنك" : "What the assistant remembers"}</Text>
        <View style={styles.knowledgeCard}>
          <View style={[styles.knowledgeRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
            <Text style={styles.knowledgeLabel}>{isArabic ? "الاسم اللي بينادي بيه" : "The name it calls you"}</Text>
            <Text style={styles.knowledgeValue}>{name}</Text>
          </View>
          <Text style={styles.knowledgeHint}>
            {isArabic
              ? "المساعد بيستخدم الاسم ده والحقائق اللي تحت بس. مش بيستنتج حاجة من إيميلك ولا من كلامك، وكل حساب بيشوف بياناته لوحده."
              : "The assistant uses this name and the facts below, nothing else. It does not infer anything from your email address or your messages, and every account sees only its own details."}
          </Text>

          {factsLoading ? (
            <View style={styles.knowledgeState}><ActivityIndicator size="small" color={colors.primary} /><Text style={styles.knowledgeStateText}>{isArabic ? "جارٍ التحميل…" : "Loading…"}</Text></View>
          ) : null}
          {!factsLoading && facts.length === 0 ? (
            <Text style={styles.knowledgeEmpty}>
              {isArabic ? "لسه مفيش حقائق. أي حاجة تكتبها هنا هي اللي المساعد هيفتكرها عنك." : "No facts yet. Whatever you write here is what the assistant will remember about you."}
            </Text>
          ) : null}
          {!factsLoading ? facts.map((fact) => (
            <View key={fact.id} style={[styles.factRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
              <Text style={styles.factText}>{fact.fact}</Text>
              <Pressable onPress={() => void removeFact(fact.id)} style={styles.factDelete} accessibilityRole="button" accessibilityLabel={isArabic ? "امسح الحقيقة" : "Delete this fact"}>
                <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
              </Pressable>
            </View>
          )) : null}

          <View style={[styles.factAddRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
            <TextInput
              value={factDraft}
              onChangeText={setFactDraft}
              maxLength={USER_FACT_MAX_LENGTH}
              placeholder={isArabic ? "اكتب حاجة تحب المساعد يفتكرها" : "Write something you want it to remember"}
              placeholderTextColor={colors.textMuted}
              style={styles.factInput}
              onSubmitEditing={() => void saveFact()}
              returnKeyType="done"
            />
            <Pressable onPress={() => void saveFact()} disabled={savingFact || !factDraft.trim()} style={[styles.factAddButton, (savingFact || !factDraft.trim()) && styles.factAddDisabled]} accessibilityRole="button">
              <Text style={styles.factAddText}>{savingFact ? "…" : (isArabic ? "أضف" : "Add")}</Text>
            </Pressable>
          </View>
          {facts.length >= MAX_USER_FACTS ? <Text style={styles.knowledgeHint}>{isArabic ? "وصلت للحد الأقصى للحقائق المحفوظة." : "You have reached the saved-facts limit."}</Text> : null}
          {factsError ? <Text style={styles.knowledgeError}>{factsError}</Text> : null}
        </View>

        <Text style={styles.section}>{isArabic ? "معرف المستخدم" : "User ID"}</Text>
        <Pressable onPress={() => void copyUserId()} style={[styles.infoRow, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button">
          <View style={[styles.infoCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
            <Text style={styles.infoValue} selectable>{user?.id ?? "—"}</Text>
            <Text style={styles.infoHint}>{isArabic ? "اضغط لنسخ المعرف" : "Tap to copy ID"}</Text>
          </View>
          <Ionicons name="copy-outline" size={19} color={colors.textSecondary} />
        </Pressable>

        <Text style={styles.section}>{isArabic ? "الأجهزة المتصلة" : "Connected devices"}</Text>
        <View style={[styles.infoRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <View style={[styles.infoCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
            <Text style={styles.infoValue}>{isArabic ? "إدارة الأجهزة غير متاحة حاليًا" : "Device management is not available yet"}</Text>
            <Text style={styles.infoHint}>{isArabic ? "لا يوجد سجل جلسات أجهزة مخصص متصل بالتطبيق حاليًا." : "No dedicated connected-device session registry is currently available."}</Text>
          </View>
          <Ionicons name="phone-portrait-outline" size={19} color={colors.textMuted} />
        </View>

        <Text style={styles.section}>{isArabic ? "إجراءات الحساب" : "Account actions"}</Text>
        <Pressable onPress={() => setLogoutVisible(true)} style={[styles.actionRow, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button">
          <Text style={styles.actionText}>{isArabic ? "تسجيل الخروج" : "Sign out"}</Text>
          <Ionicons name="log-out-outline" size={19} color={colors.textSecondary} />
        </Pressable>
        <Pressable onPress={() => setDeleteRequestVisible(true)} style={[styles.actionRow, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityRole="button">
          <Text style={styles.deleteText}>{isArabic ? "طلب حذف الحساب" : "Request account deletion"}</Text>
          <Ionicons name="trash-outline" size={19} color={colors.textSecondary} />
        </Pressable>
        <Text style={styles.notice}>{isArabic ? "الحذف المباشر غير متاح بعد لعدم وجود مسار آمن معتمد لحذف الحساب وبياناته. يمكنك إرسال طلب رسمي للدعم؛ إرسال الطلب لا يحذف الحساب تلقائيًا." : "Direct deletion is not available yet because no approved safe account-and-data deletion workflow exists. You can submit a formal support request; submitting it does not automatically delete the account."}</Text>
      </ScrollView>

      <BottomSheet visible={nameEditVisible} title={isArabic ? "تعديل الاسم" : "Edit name"} onClose={() => setNameEditVisible(false)}>
        <View style={styles.nameEditSheet}>
          <TextInput
            value={nameDraft}
            onChangeText={setNameDraft}
            maxLength={80}
            autoCapitalize="words"
            placeholder={isArabic ? "الاسم" : "Name"}
            placeholderTextColor={colors.textMuted}
            style={styles.nameInput}
          />
          <View style={[styles.sheetActions, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
            <Pressable onPress={() => setNameEditVisible(false)} style={styles.cancelButton} disabled={savingName}><Text style={styles.cancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text></Pressable>
            <Pressable onPress={() => void saveProfileName()} style={styles.confirmButton} disabled={savingName}><Text style={styles.confirmText}>{savingName ? (isArabic ? "جارٍ الحفظ…" : "Saving…") : (isArabic ? "حفظ" : "Save")}</Text></Pressable>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet visible={logoutVisible} title={isArabic ? "تسجيل الخروج؟" : "Sign out?"} onClose={() => setLogoutVisible(false)}>
        <Text style={styles.sheetText}>{isArabic ? "هل تريد تسجيل الخروج من هذا الحساب؟" : "Do you want to sign out of this account?"}</Text>
        <View style={[styles.sheetActions, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <Pressable onPress={() => setLogoutVisible(false)} style={styles.cancelButton}><Text style={styles.cancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text></Pressable>
          <Pressable onPress={() => void doLogout()} disabled={loggingOut} style={styles.confirmButton}><Text style={styles.confirmText}>{loggingOut ? (isArabic ? "جارٍ الخروج…" : "Signing out…") : (isArabic ? "تسجيل الخروج" : "Sign out")}</Text></Pressable>
        </View>
      </BottomSheet>

      <BottomSheet visible={deleteRequestVisible} title={isArabic ? "طلب حذف الحساب" : "Request account deletion"} onClose={() => setDeleteRequestVisible(false)}>
        <Text style={styles.sheetText}>{isArabic ? "سيتم فتح نموذج الدعم مع تعبئة طلب حذف الحساب. هذا يرسل طلبًا للمراجعة ولا يحذف الحساب تلقائيًا." : "The support form will open with an account deletion request prefilled. This submits a request for review and does not automatically delete the account."}</Text>
        <View style={[styles.sheetActions, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <Pressable onPress={() => setDeleteRequestVisible(false)} style={styles.cancelButton}><Text style={styles.cancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text></Pressable>
          <Pressable onPress={continueDeletionRequest} style={styles.confirmButton}><Text style={styles.confirmText}>{isArabic ? "متابعة للدعم" : "Continue to support"}</Text></Pressable>
        </View>
      </BottomSheet>
    </>
  );
}

const createStyles = (colors: ThemePalette, isArabic: boolean) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  // One narrow centred column on a flat surface: the page itself carries the ground, not cards.
  content: { width: "100%", maxWidth: 780, alignSelf: "center", paddingHorizontal: 20, paddingTop: 12, paddingBottom: 96, gap: 2 },
  header: { alignItems: "center", gap: 12, marginBottom: 10 },
  back: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  heading: { flex: 1, color: colors.textPrimary, fontSize: 20, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
  profileCard: { alignItems: "center", gap: 12, paddingVertical: 18 },
  editNameButton: { minHeight: 40, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: 7 },
  editNameText: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  listCard: { },
  accountRow: { minHeight: 66, alignItems: "center", gap: 14, paddingVertical: 14 },
  accountRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  accountIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  botIcon: { width: 30, height: 30, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated },
  accountCopy: { flex: 1, gap: 2 },
  accountName: { color: colors.textPrimary, fontSize: 14, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  accountState: { color: colors.textMuted, fontSize: 12, textAlign: isArabic ? "right" : "left" },
  accountCount: { color: colors.textSecondary, fontSize: 11, fontWeight: "700" },
  connectionNote: { color: colors.textMuted, fontSize: 10, lineHeight: 16, marginTop: 10, textAlign: isArabic ? "right" : "left" },
  nameEditSheet: { gap: 12 },
  nameInput: { minHeight: 48, borderWidth: 1, borderColor: colors.divider, borderRadius: 12, paddingHorizontal: 14, color: colors.textPrimary, backgroundColor: colors.surface, textAlign: isArabic ? "right" : "left" },
  avatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  avatarImage: { width: 58, height: 58, borderRadius: 29 },
  avatarText: { color: colors.textPrimary, fontSize: 24, fontWeight: "800" },
  profileCopy: { flex: 1, gap: 4 },
  name: { color: colors.textPrimary, fontSize: 19, fontWeight: "800" },
  email: { color: colors.textMuted, fontSize: 13 },
  section: { color: colors.textMuted, fontSize: 12, fontWeight: "600", marginTop: 34, marginBottom: 8, textAlign: isArabic ? "right" : "left" },
  knowledgeCard: { gap: 10, paddingVertical: 4 },
  knowledgeRow: { alignItems: "center", justifyContent: "space-between", gap: 10 },
  knowledgeLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
  knowledgeValue: { color: colors.textPrimary, fontSize: 14, fontWeight: "800" },
  knowledgeHint: { color: colors.textMuted, fontSize: 11, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  knowledgeEmpty: { color: colors.textSecondary, fontSize: 12, lineHeight: 20, textAlign: isArabic ? "right" : "left" },
  knowledgeState: { flexDirection: "row", alignItems: "center", gap: 8 },
  knowledgeStateText: { color: colors.textSecondary, fontSize: 12 },
  knowledgeError: { color: colors.error, fontSize: 11, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  factRow: { alignItems: "center", gap: 8, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.divider },
  factText: { flex: 1, color: colors.textPrimary, fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  factDelete: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  factAddRow: { alignItems: "center", gap: 8 },
  factInput: { flex: 1, minHeight: 44, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 11, paddingHorizontal: 12, color: colors.textPrimary, backgroundColor: colors.inputBackground, textAlign: isArabic ? "right" : "left" },
  factAddButton: { minHeight: 44, paddingHorizontal: 16, borderRadius: 11, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  factAddDisabled: { opacity: 0.45 },
  factAddText: { color: colors.onPrimary, fontSize: 12, fontWeight: "800" },
  infoRow: { minHeight: 68, alignItems: "center", justifyContent: "space-between", gap: 14, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  infoCopy: { flex: 1, gap: 4 },
  infoValue: { color: colors.textPrimary, fontSize: 12, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  infoHint: { color: colors.textMuted, fontSize: 10, lineHeight: 16, textAlign: isArabic ? "right" : "left" },
  actionRow: { minHeight: 58, alignItems: "center", justifyContent: "space-between", paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  actionText: { color: colors.textPrimary, fontSize: 13, fontWeight: "700" },
  deleteText: { color: colors.textPrimary, fontSize: 13, fontWeight: "700" },
  notice: { color: colors.textMuted, fontSize: 11, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  sheetText: { color: colors.textSecondary, fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
  sheetActions: { gap: 10, marginTop: 18 },
  cancelButton: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center" },
  cancelText: { color: colors.textPrimary, fontSize: 12, fontWeight: "700" },
  confirmButton: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  confirmText: { color: colors.onPrimary, fontSize: 12, fontWeight: "800" },
});
