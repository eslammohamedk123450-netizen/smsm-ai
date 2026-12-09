import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";
import { slugifySlotKey, vaultService, type VaultEntry, type VaultGrant, type VaultPermissionRequest } from "./vault-service";

const STATUS_LABEL: Record<VaultGrant["status"], string> = {
  active: "ساري",
  consumed: "استُهلك",
  revoked: "ملغي",
  expired: "منتهي",
};

export default function VaultScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { show } = useToast();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);

  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [grants, setGrants] = useState<VaultGrant[]>([]);
  const [requests, setRequests] = useState<VaultPermissionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [label, setLabel] = useState("");
  const [actions, setActions] = useState("");
  const [maxUses, setMaxUses] = useState("100");

  const load = useCallback(async () => {
    setError("");
    try {
      const [nextEntries, nextGrants, nextRequests] = await Promise.all([
        vaultService.list(),
        vaultService.listGrants(),
        vaultService.listRequests(),
      ]);
      setEntries(nextEntries);
      setGrants(nextGrants);
      setRequests(nextRequests);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذّر تحميل الخزنة.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    if (user) void load();
    return undefined;
  }, [load, user]));

  const addSecret = async () => {
    const cleanLabel = label.trim();
    const actionList = actions.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    const ceiling = Number.parseInt(maxUses, 10);
    if (cleanLabel.length < 2) {
      show("اكتب اسمًا واضحًا للسر.", "error");
      return;
    }
    if (actionList.length === 0) {
      show("اكتب على الأقل استخدامًا واحدًا مسموحًا به، مثل openai.chat", "error");
      return;
    }
    if (!Number.isFinite(ceiling) || ceiling < 1 || ceiling > 100000) {
      show("حد الاستخدام لازم يكون رقمًا بين 1 و100000.", "error");
      return;
    }
    const slotKey = slugifySlotKey(cleanLabel);
    if (!slotKey) {
      show("الاسم لازم يحتوي حروفًا إنجليزية أو أرقامًا ليصبح مفتاحًا للسر.", "error");
      return;
    }

    setBusy("create");
    try {
      const link = await vaultService.createCaptureLink({
        slotKey,
        label: cleanLabel,
        allowedActions: actionList,
        maxUses: ceiling,
      });
      const token = new URL(link.url, "https://placeholder.local").searchParams.get("token") ?? "";
      setShowAdd(false);
      setLabel("");
      setActions("");
      if (!token) throw new Error("تعذّر إنشاء رابط الإضافة.");
      router.push({ pathname: "/vault", params: { token } } as never);
    } catch (cause) {
      show(cause instanceof Error ? cause.message : "تعذّر إنشاء رابط الإضافة.", "error");
    } finally {
      setBusy(null);
    }
  };

  const removeEntry = (entry: VaultEntry) => {
    Alert.alert(
      "حذف السر",
      `سيتم حذف «${entry.label}» نهائيًا مع القيمة المحفوظة، وستُلغى كل الأذونات المرتبطة به. لا يمكن التراجع.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "حذف",
          style: "destructive",
          onPress: () => {
            setBusy(entry.slotKey);
            void (async () => {
              try {
                await vaultService.deleteEntry(entry.slotKey);
                await load();
                show("تم حذف السر.", "success");
              } catch (cause) {
                show(cause instanceof Error ? cause.message : "تعذّر حذف السر.", "error");
              } finally {
                setBusy(null);
              }
            })();
          },
        },
      ],
    );
  };

  const revoke = (grant: VaultGrant) => {
    setBusy(grant.grantId);
    void (async () => {
      try {
        await vaultService.revokeGrant(grant.grantId);
        await load();
        show("تم إلغاء الإذن.", "success");
      } catch (cause) {
        show(cause instanceof Error ? cause.message : "تعذّر إلغاء الإذن.", "error");
      } finally {
        setBusy(null);
      }
    })();
  };

  if (!user) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>سجّل الدخول لعرض خزنتك</Text>
          <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.push("/login" as never)}>
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>تسجيل الدخول</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const activeGrants = grants.filter((grant) => grant.status === "active");

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.header, { borderBottomColor: colors.divider }]}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>خزنة الأسرار</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            الأسرار هنا للاستخدام فقط: بعد الحفظ لا تقرأها أنت ولا يقرأها الوكيل. لا يوجد زر لإظهارها أو نسخها، وهذا مقصود.
          </Text>
        </View>

        {loading ? <ActivityIndicator style={styles.spinner} color={colors.primary} /> : null}
        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}

        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>الأسرار المحفوظة</Text>
            <TouchableOpacity onPress={() => setShowAdd((value) => !value)} style={styles.inlineAction}>
              <Ionicons name={showAdd ? "close" : "add"} size={18} color={colors.primary} />
              <Text style={[styles.inlineActionText, { color: colors.primary }]}>{showAdd ? "إغلاق" : "إضافة"}</Text>
            </TouchableOpacity>
          </View>

          {showAdd ? (
            <View style={styles.form}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>اسم السر</Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="مفتاح OpenAI"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
              />
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>ما يُسمح باستخدامه فيه (مفصول بفواصل)</Text>
              <TextInput
                value={actions}
                onChangeText={setActions}
                placeholder="openai.chat, openai.embeddings"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
              />
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>أقصى عدد مرات استخدام</Text>
              <TextInput
                value={maxUses}
                onChangeText={setMaxUses}
                keyboardType="number-pad"
                style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
              />
              <Text style={[styles.hint, { color: colors.textMuted }]}>
                الرابط يصلح لمرة واحدة ولمدة ٣٠ دقيقة، ويفتح صفحة تُلصق فيها القيمة مباشرة في الخزنة.
              </Text>
              <TouchableOpacity
                disabled={busy === "create"}
                onPress={() => void addSecret()}
                style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy === "create" ? 0.6 : 1 }]}
              >
                <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
                  {busy === "create" ? "جارٍ الإنشاء…" : "إنشاء رابط الإضافة"}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {!loading && entries.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أسرار محفوظة بعد.</Text>
          ) : null}

          {entries.map((entry) => (
            <View key={entry.slotKey} style={[styles.row, { borderTopColor: colors.divider }]}>
              <View style={styles.rowMain}>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{entry.label}</Text>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{entry.slotKey}</Text>
                <Text style={[styles.rowMeta, { color: colors.textSecondary }]}>
                  الاستخدام: {entry.usesCount} من {entry.maxUses}
                </Text>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                  يُسمح بـ: {entry.allowedActions.join(", ") || "لا شيء"}
                </Text>
              </View>
              <TouchableOpacity onPress={() => removeEntry(entry)} disabled={busy === entry.slotKey} style={styles.rowAction}>
                <Ionicons name="trash-outline" size={18} color={colors.error} />
              </TouchableOpacity>
            </View>
          ))}
        </View>

        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>الأذونات ({activeGrants.length} سارية)</Text>
          </View>
          {!loading && grants.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لم يُمنح أي إذن استخدام بعد.</Text>
          ) : null}
          {grants.map((grant) => (
            <View key={grant.grantId} style={[styles.row, { borderTopColor: colors.divider }]}>
              <View style={styles.rowMain}>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                  {grant.label} — {grant.actionKey}
                </Text>
                <Text style={[styles.rowMeta, { color: colors.textSecondary }]}>
                  {grant.scope === "once" ? "مرة واحدة" : "دائمًا"} · استُخدم {grant.usesCount} من {grant.usesLimit} · {STATUS_LABEL[grant.status]}
                </Text>
              </View>
              {grant.status === "active" ? (
                <TouchableOpacity onPress={() => revoke(grant)} disabled={busy === grant.grantId} style={styles.rowAction}>
                  <Ionicons name="close-circle-outline" size={18} color={colors.error} />
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </View>

        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>سجل الطلبات</Text>
          </View>
          {!loading && requests.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد طلبات إذن.</Text>
          ) : null}
          {requests.map((request) => (
            <View key={request.requestId} style={[styles.row, { borderTopColor: colors.divider }]}>
              <View style={styles.rowMain}>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                  {request.label} — {request.actionKey}
                </Text>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                  {request.state === "once" ? "سُمح مرة واحدة" : request.state === "always" ? "سُمح دائمًا" : request.state === "denied" ? "رُفض" : request.state === "open" ? "بانتظار ردك" : "منتهي"}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1 },
    content: { padding: 16, gap: 14, paddingBottom: 40 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24 },
    header: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 12, gap: 6 },
    title: { fontSize: 22, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
    subtitle: { fontSize: 13, lineHeight: 20, textAlign: isArabic ? "right" : "left" },
    spinner: { marginTop: 8 },
    error: { textAlign: "center" },
    card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 10 },
    cardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between" },
    cardTitle: { fontSize: 16, fontWeight: "700" },
    inlineAction: { flexDirection: "row", alignItems: "center", gap: 4 },
    inlineActionText: { fontSize: 13, fontWeight: "700" },
    form: { gap: 8 },
    fieldLabel: { fontSize: 12, fontWeight: "600" },
    input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
    hint: { fontSize: 11, lineHeight: 17 },
    empty: { fontSize: 13, textAlign: isArabic ? "right" : "left" },
    row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: 10 },
    rowMain: { flex: 1, gap: 2 },
    rowTitle: { fontSize: 14, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
    rowMeta: { fontSize: 12, textAlign: isArabic ? "right" : "left" },
    rowAction: { padding: 6 },
    primaryButton: { borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 4 },
    primaryButtonText: { fontSize: 14, fontWeight: "800" },
  });
}
