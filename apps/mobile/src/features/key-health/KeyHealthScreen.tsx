import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useToast } from "../../components/ui/Toast";
import {
  Chip,
  EmptyState,
  PrimaryButton,
  SectionCard,
  StatTile,
  VaultHeader,
} from "../vault/vault-ui";
import {
  describeWhen,
  KEY_HEALTH_LABEL,
  keyHealthService,
  type KeyHealthNotice,
  type KeyHealthRow,
} from "./key-health-service";
import { humanMessage } from "../../lib/errors/human-message";

/**
 * Two lists, as the owner asked: what works and what is stopped.
 *
 * Every row names the service, the account, when it was last checked, what the
 * provider answered and why it is stopped. Nothing here can show a key: the
 * screen only reads metadata.
 */
export default function KeyHealthScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useSulyTheme();
  const { show } = useToast();
  const { width } = useWindowDimensions();
  const wide = width >= 980;

  const [rows, setRows] = useState<KeyHealthRow[]>([]);
  const [notices, setNotices] = useState<KeyHealthNotice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const [nextRows, nextNotices] = await Promise.all([
        keyHealthService.lists(),
        keyHealthService.notices().catch(() => [] as KeyHealthNotice[]),
      ]);
      setRows(nextRows);
      setNotices(nextNotices);
    } catch (cause) {
      setError(humanMessage(cause, true, "تعذّر تحميل حالة المفاتيح."));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (user) void load();
      return undefined;
    }, [load, user]),
  );

  const checkNow = async () => {
    setBusy(true);
    try {
      const queued = await keyHealthService.checkNow();
      show(queued > 0 ? `بدأنا فحص ${queued} مفتاح، النتيجة بتظهر هنا` : "كل المفاتيح اتفحصت دلوقتي خلاص", "success");
      setTimeout(() => void load(), 5000);
    } catch (cause) {
      show(humanMessage(cause, true, "تعذّر بدء الفحص."), "error");
    } finally {
      setBusy(false);
    }
  };

  const { working, stopped, unwatchable, pending } = useMemo(
    () => ({
      working: rows.filter((row) => row.status === "working"),
      stopped: rows.filter((row) => row.status === "stopped"),
      unwatchable: rows.filter((row) => row.status === "unwatchable"),
      pending: rows.filter((row) => row.status === "unchecked"),
    }),
    [rows],
  );

  const recoveredSlots = notices.flatMap((notice) => notice.recoveredSlots);

  const renderRow = (row: KeyHealthRow) => (
    <View key={row.slotKey} style={[styles.row, { borderColor: colors.divider }]}>
      <View style={styles.rowMain}>
        <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{row.service}</Text>
        <Text style={[styles.rowMeta, { color: colors.textSecondary }]} numberOfLines={1}>
          {row.accountLabel || row.slotKey}
        </Text>
        <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
          آخر فحص: {describeWhen(row.lastCheckedAt)}
          {row.lastResult ? ` · ${row.lastResult}${row.lastNote ? ` · ${row.lastNote}` : ""}` : ""}
        </Text>
        {row.status === "stopped" && row.stoppedReason ? (
          <Text style={[styles.rowReason, { color: colors.error }]}>{row.stoppedReason}</Text>
        ) : null}
        {row.status === "unwatchable" && row.lastNote ? (
          <Text style={[styles.rowReason, { color: colors.textSecondary }]}>{row.lastNote}</Text>
        ) : null}
        {row.status === "working" && row.lastRecoveredAt ? (
          <Text style={[styles.rowReason, { color: colors.textSecondary }]}>
            رجع يشتغل {describeWhen(row.lastRecoveredAt)}
          </Text>
        ) : null}
      </View>
      <Chip label={KEY_HEALTH_LABEL[row.status]} mono />
    </View>
  );

  if (!user) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={styles.centered}>
          <Text style={[styles.centerTitle, { color: colors.textPrimary }]}>سجّل الدخول تشوف حالة مفاتيحك</Text>
          <PrimaryButton label="تسجيل الدخول" onPress={() => router.push("/login" as never)} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.shell, wide && styles.shellWide]}>
          <VaultHeader
            title="صحة المفاتيح"
            subtitle="كل مفتاح بيتفحص بطلب مجاني عند المزوّد نفسه — من غير أي استهلاك ولا رصيد. الشغال في قايمة، والواقف في قايمة تانية بسبب واضح."
            actionLabel="ارجع للخزنة"
            onAction={() => router.push("/vault" as never)}
            compact={width < 700}
          />

          <View style={styles.statsRow}>
            <StatTile icon="checkmark-circle-outline" value={String(working.length)} label="شغال" />
            <StatTile icon="alert-circle-outline" value={String(stopped.length)} label="واقف" />
            <StatTile icon="eye-off-outline" value={String(unwatchable.length)} label="مش بيتفحص مجانًا" />
            <StatTile icon="time-outline" value={String(pending.length)} label="مستني فحص" />
          </View>

          {recoveredSlots.length > 0 ? (
            <View style={[styles.recovered, { borderColor: colors.divider, backgroundColor: colors.surface }]}>
              <Ionicons name="sparkles-outline" size={18} color={colors.textPrimary} />
              <Text style={[styles.recoveredText, { color: colors.textPrimary }]}>
                رجع يشتغل: {recoveredSlots.join("، ")}
              </Text>
            </View>
          ) : null}

          <PrimaryButton label={busy ? "بيفحص…" : "افحص دلوقتي"} onPress={() => void checkNow()} loading={busy} />

          {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}

          {loading ? <ActivityIndicator color={colors.textPrimary} /> : null}

          <SectionCard icon="alert-circle-outline" title="المفاتيح الواقفة" count={stopped.length}>
            {stopped.length === 0 ? (
              <EmptyState
                icon="checkmark-done-outline"
                title="مفيش مفتاح واقف"
                body="كل المفاتيح اللي في خزنتك بترد على مزوّدها دلوقتي."
              />
            ) : (
              stopped.map(renderRow)
            )}
          </SectionCard>

          <SectionCard icon="checkmark-circle-outline" title="المفاتيح الشغالة" count={working.length}>
            {working.length === 0 ? (
              <EmptyState icon="hourglass-outline" title="لسه مفيش فحص" body="دوس «افحص دلوقتي» والقايمة هتتملى." />
            ) : (
              working.map(renderRow)
            )}
          </SectionCard>

          <SectionCard icon="eye-off-outline" title="مش بيتفحص مجانًا" count={unwatchable.length}>
            {unwatchable.length === 0 ? (
              <EmptyState icon="shield-checkmark-outline" title="كل الخدمات بتتفحص" body="مفيش خدمة محتاجة فحص مدفوع." />
            ) : (
              unwatchable.map(renderRow)
            )}
          </SectionCard>

          <Text style={[styles.footnote, { color: colors.textMuted }]}>
            المفتاح الشغال بيتفحص كل ٦ ساعات، والواقف كل ربع ساعة، والجدولين بيتغيروا من إعدادات النظام.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 40 },
  shell: { width: "100%", maxWidth: 720, alignSelf: "center", paddingHorizontal: 16, gap: 14 },
  shellWide: { maxWidth: 980 },
  statsRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: "600" },
  rowMeta: { fontSize: 12 },
  rowReason: { fontSize: 12, marginTop: 2 },
  recovered: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
  },
  recoveredText: { flex: 1, fontSize: 13 },
  error: { fontSize: 13 },
  footnote: { fontSize: 11, textAlign: "center", marginTop: 6 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  centerTitle: { fontSize: 16, textAlign: "center" },
});
