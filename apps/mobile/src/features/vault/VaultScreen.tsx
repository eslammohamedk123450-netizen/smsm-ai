import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";
import { slugifySlotKey, vaultService, type VaultDeposit, type VaultDepositPartyRow, type VaultEntry, type VaultGrant, type VaultPermissionRequest } from "./vault-service";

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
  const [deposits, setDeposits] = useState<VaultDeposit[]>([]);
  const [partyLabel, setPartyLabel] = useState("");
  const [partyLink, setPartyLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [adoptFor, setAdoptFor] = useState<string | null>(null);
  const [adoptSlot, setAdoptSlot] = useState("");
  const [adoptActions, setAdoptActions] = useState("");
  const [adoptUses, setAdoptUses] = useState("100");
  const [parties, setParties] = useState<VaultDepositPartyRow[]>([]);

  const load = useCallback(async () => {
    setError("");
    try {
      const [nextEntries, nextGrants, nextRequests, nextDeposits, nextParties] = await Promise.all([
        vaultService.list(),
        vaultService.listGrants(),
        vaultService.listRequests(),
        vaultService.listDeposits().catch(() => [] as VaultDeposit[]),
        vaultService.listDepositParties().catch(() => [] as VaultDepositPartyRow[]),
      ]);
      setParties(nextParties);
      setEntries(nextEntries);
      setGrants(nextGrants);
      setRequests(nextRequests);
      setDeposits(nextDeposits);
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


  const copyLink = async (url: string) => {
    await Clipboard.setStringAsync(url);
    show("تم نسخ الرابط.", "success");
  };

  const createDepositParty = async () => {
    const clean = partyLabel.trim();
    if (clean.length < 2) {
      show("اكتب اسم الجهة التي ستودع.", "error");
      return;
    }
    setBusy("party");
    try {
      const party = await vaultService.createDepositParty(clean, 100);
      setPartyLink({ url: party.url, expiresAt: party.expiresAt });
      setPartyLabel("");
    } catch (cause) {
      show(cause instanceof Error ? cause.message : "تعذّر إنشاء مفتاح الإيداع.", "error");
    } finally {
      setBusy(null);
    }
  };

  const revokeParty = async (party: VaultDepositPartyRow) => {
    setBusy(party.partyId);
    try {
      await vaultService.revokeDepositParty(party.partyId);
      await load();
      show("أُلغي مفتاح الإيداع.", "success");
    } catch (cause) {
      show(cause instanceof Error ? cause.message : "تعذّر إلغاء مفتاح الإيداع.", "error");
    } finally {
      setBusy(null);
    }
  };

  const startAdopt = (deposit: VaultDeposit) => {
    setAdoptFor(deposit.depositId);
    setAdoptSlot(slugifySlotKey(deposit.service) || "");
    setAdoptActions("");
    setAdoptUses("100");
  };

  const adopt = async (deposit: VaultDeposit) => {
    const actionList = adoptActions.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    const uses = Number.parseInt(adoptUses, 10);
    if (!adoptSlot.trim()) {
      show("اختر اسمًا للسر داخل خزنتك.", "error");
      return;
    }
    if (actionList.length === 0) {
      show("حدّد ما يُسمح باستخدام هذا السر فيه.", "error");
      return;
    }
    setBusy(deposit.depositId);
    try {
      await vaultService.adoptDeposit({
        depositId: deposit.depositId,
        slotKey: adoptSlot.trim().toLowerCase(),
        allowedActions: actionList,
        maxUses: Number.isFinite(uses) ? uses : 100,
      });
      setAdoptFor(null);
      await load();
      show("تم قبول الإيداع في خزنتك.", "success");
    } catch (cause) {
      show(cause instanceof Error ? cause.message : "تعذّر قبول الإيداع.", "error");
    } finally {
      setBusy(null);
    }
  };

  const discard = async (deposit: VaultDeposit) => {
    setBusy(deposit.depositId);
    try {
      await vaultService.discardDeposit(deposit.depositId);
      await load();
      show("حُذف الإيداع.", "success");
    } catch (cause) {
      show(cause instanceof Error ? cause.message : "تعذّر حذف الإيداع.", "error");
    } finally {
      setBusy(null);
    }
  };

  const activeGrants = grants.filter((grant) => grant.status === "active");
  const pendingDeposits = deposits.filter((deposit) => deposit.state === "pending").length;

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
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>الإيداعات من الخارج</Text>
            <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{pendingDeposits} بانتظار قرارك</Text>
          </View>
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            جهة خارجية تودع سرًا في خزنتك ولا تقرأ شيئًا منها: لا ترى ما لديك، ولا تستطيع تعديل سر موجود. ما يصل يبقى هنا حتى تقبله أنت وتحدد ما يُسمح باستخدامه فيه.
          </Text>
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>اسم الجهة (لإنشاء مفتاح إيداع)</Text>
          <TextInput
            value={partyLabel}
            onChangeText={setPartyLabel}
            placeholder="Polt"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
          />
          <TouchableOpacity
            disabled={busy === "party"}
            onPress={() => void createDepositParty()}
            style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy === "party" ? 0.6 : 1 }]}
          >
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
              {busy === "party" ? "جارٍ الإنشاء…" : "إنشاء رابط تسليم مفتاح الإيداع"}
            </Text>
          </TouchableOpacity>
          {partyLink ? (
            <View style={[styles.linkBox, { borderColor: colors.divider, backgroundColor: colors.background }]}>
              <Text selectable style={[styles.linkText, { color: colors.textPrimary }]}>{partyLink.url}</Text>
              <TouchableOpacity style={styles.inlineAction} onPress={() => void copyLink(partyLink.url)}>
                <Ionicons name="copy-outline" size={16} color={colors.primary} />
                <Text style={[styles.inlineActionText, { color: colors.primary }]}>نسخ رابط التسليم</Text>
              </TouchableOpacity>
              <Text style={[styles.hint, { color: colors.textMuted }]}>
                أرسل هذا الرابط للجهة: تفتحه مرة واحدة وتنسخ المفتاح منه. ينتهي في {formatShortDate(partyLink.expiresAt)}، والمفتاح نفسه لا يظهر هنا أبدًا.
              </Text>
            </View>
          ) : null}

          {parties.length > 0 ? (
            <View style={styles.form}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>مفاتيح الإيداع الصادرة</Text>
              {parties.map((party) => (
                <View key={party.partyId} style={[styles.row, { borderTopColor: colors.divider }]}>
                  <View style={styles.rowMain}>
                    <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{party.label}</Text>
                    <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                      أودع {party.depositCount} من {party.maxDeposits} ·{" "}
                      {party.revokedAt ? `ملغي (${formatShortDate(party.revokedAt)})` : "ساري"}
                    </Text>
                  </View>
                  {party.revokedAt ? null : (
                    <TouchableOpacity onPress={() => void revokeParty(party)} disabled={busy === party.partyId} style={styles.rowAction}>
                      <Ionicons name="close-circle-outline" size={18} color={colors.error} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </View>
          ) : null}

          {!loading && deposits.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لم يصل أي إيداع بعد.</Text>
          ) : null}
          {deposits.map((deposit) => (
            <View key={deposit.depositId} style={[styles.row, { borderTopColor: colors.divider }]}>
              <View style={styles.rowMain}>
                <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{deposit.service} — {deposit.account}</Text>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                  من {deposit.partyLabel} · {formatShortDate(deposit.createdAt)} · {deposit.valueLength} حرفًا ·{" "}
                  {deposit.state === "pending" ? "بانتظار قرارك" : deposit.state === "adopted" ? "مقبول" : "محذوف"}
                </Text>
                {deposit.note ? <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{deposit.note}</Text> : null}
                {adoptFor === deposit.depositId ? (
                  <View style={styles.form}>
                    <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>اسمه في خزنتك</Text>
                    <TextInput
                      value={adoptSlot}
                      onChangeText={setAdoptSlot}
                      autoCapitalize="none"
                      style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
                    />
                    <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>ما يُسمح باستخدامه فيه (مفصول بفواصل)</Text>
                    <TextInput
                      value={adoptActions}
                      onChangeText={setAdoptActions}
                      placeholder="openai.chat"
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
                    />
                    <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>أقصى عدد مرات استخدام</Text>
                    <TextInput
                      value={adoptUses}
                      onChangeText={setAdoptUses}
                      keyboardType="number-pad"
                      style={[styles.input, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary }]}
                    />
                    <TouchableOpacity
                      disabled={busy === deposit.depositId}
                      onPress={() => void adopt(deposit)}
                      style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy === deposit.depositId ? 0.6 : 1 }]}
                    >
                      <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>قبول في خزنتي</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
              {deposit.state === "pending" ? (
                <View>
                  <TouchableOpacity onPress={() => startAdopt(deposit)} style={styles.rowAction}>
                    <Ionicons name="checkmark-circle-outline" size={18} color={colors.primary} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => void discard(deposit)} disabled={busy === deposit.depositId} style={styles.rowAction}>
                    <Ionicons name="trash-outline" size={18} color={colors.error} />
                  </TouchableOpacity>
                </View>
              ) : null}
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

function formatShortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "7 أيام";
  return date.toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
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
    linkBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10, gap: 8 },
    linkText: { fontSize: 12, fontFamily: "monospace", textAlign: "left" },
    primaryButton: { borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 4 },
    primaryButtonText: { fontSize: 14, fontWeight: "800" },
  });
}
