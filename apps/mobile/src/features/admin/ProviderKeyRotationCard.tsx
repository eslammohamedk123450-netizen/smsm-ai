import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { adminService, type ProviderKeyRow, type ProviderKeySwitchRow } from "./admin-service";
import { humanMessage } from "../../lib/errors/human-message";

// Which provider key is serving right now, when it was last probed, and why it
// changed. Read-only on purpose: a key value is entered on the server and never
// travels through the app, so this screen shows state and nothing else.

const STATUS_LABEL: Record<string, string> = {
  active: "شغال",
  quota_exhausted: "الحصة خلصت",
  auth_failed: "المفتاح مرفوض",
  rate_limited: "ضغط مؤقت",
  unhealthy: "متعطل",
  disabled: "موقوف",
};

const EVENT_LABEL: Record<string, string> = {
  switch: "تحويل",
  chain_exhausted: "كل المفاتيح خلصت",
  failure: "فشل",
  probe_failed: "فحص فاشل",
  probe_ok: "فحص سليم",
  recovered: "رجع يشتغل",
  register: "تسجيل",
  manual_status: "تغيير يدوي",
};

function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

function relativeTime(value: string | null): string {
  if (!value) return "لسه ما اتفحصش";
  const then = Date.parse(value);
  if (Number.isNaN(then)) return "—";
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return "دلوقتي";
  if (minutes < 60) return `من ${minutes} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `من ${hours} ساعة`;
  return `من ${Math.round(hours / 24)} يوم`;
}

export function ProviderKeyRotationCard() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [keys, setKeys] = useState<ProviderKeyRow[]>([]);
  const [switches, setSwitches] = useState<ProviderKeySwitchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const state = await adminService.getProviderKeyStatus();
      setKeys(state.keys);
      setSwitches(state.switches);
    } catch (cause) {
      setError(humanMessage(cause, true, "تعذر تحميل حالة المفاتيح. طبّق migration 20261209233000 أولاً."));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const byProvider = useMemo(() => {
    const groups = new Map<string, ProviderKeyRow[]>();
    for (const row of keys) {
      const list = groups.get(row.provider_name) ?? [];
      list.push(row);
      groups.set(row.provider_name, list);
    }
    return [...groups.entries()];
  }, [keys]);

  const liveCount = keys.filter((row) => (row.live_for_models?.length ?? 0) > 0).length;

  return <View style={styles.card}>
    <View style={styles.heading}>
      <View style={styles.headingCopy}>
        <Text style={styles.title}>مفاتيح المزودين</Text>
        <Text style={styles.help}>مفتاح واحد شغال لكل نموذج. لو الحصة خلصت أو المفتاح اترفض، النظام بيحوّل لوحده للمفتاح اللي بعده المسموح له بالنموذج ده، وبيسجّل سبب التحويل.</Text>
      </View>
      <Pressable onPress={() => void load()} disabled={loading} style={styles.refresh}>
        <Text style={styles.refreshText}>{loading ? "..." : "تحديث"}</Text>
      </Pressable>
    </View>

    {loading ? <ActivityIndicator color={colors.primary} /> : <>
      {keys.length === 0 ? <Text style={styles.empty}>مفيش مفاتيح مسجلة. المزود لسه شغال على مفتاحه الواحد القديم.</Text> : <>
        <Text style={styles.summary}>{keys.length} مفتاح · {liveCount} بيخدم دلوقتي</Text>
        {byProvider.map(([provider, rows]) => <View key={provider} style={styles.providerBlock}>
          <Text style={styles.providerName}>{provider}</Text>
          {rows.map((row) => {
            const liveFor = row.live_for_models ?? [];
            const models = (row.models?.length ?? 0) > 0 ? row.models ?? [] : ["كل نماذج المزود"];
            return <View key={row.key_id} style={styles.keyRow}>
              <View style={styles.keyHead}>
                <Text style={[styles.badge, row.status === "active" ? styles.badgeOk : styles.badgeOff]}>{statusLabel(row.status)}</Text>
                <Text style={styles.keyLabel}>{row.label}</Text>
              </View>
              <Text style={styles.keyMeta}>{row.account_hint ? `${row.account_hint} · ` : ""}أولوية {row.priority}</Text>
              <Text style={styles.keyMeta}>مسموح له: {models.join("، ")}</Text>
              <Text style={[styles.keyMeta, liveFor.length > 0 && styles.liveLine]}>
                {liveFor.length > 0 ? `بيخدم دلوقتي: ${liveFor.join("، ")}` : "مش بيخدم أي نموذج دلوقتي"}
              </Text>
              <Text style={styles.keyMeta}>آخر فحص: {relativeTime(row.last_probe_at)}{row.last_probe_latency_ms ? ` · ${row.last_probe_latency_ms}ms` : ""}{row.last_probe_status && row.last_probe_status !== "ok" ? ` · ${row.last_probe_status}` : ""}</Text>
              {row.cooldown_until && Date.parse(row.cooldown_until) > Date.now()
                ? <Text style={styles.keyMeta}>مستبعد لحد: {new Date(row.cooldown_until).toLocaleString("ar-EG")}</Text>
                : null}
            </View>;
          })}
        </View>)}
      </>}

      {switches.length > 0 ? <View style={styles.providerBlock}>
        <Text style={styles.providerName}>آخر التحويلات</Text>
        {switches.slice(0, 8).map((row) => <View key={row.id} style={styles.switchRow}>
          <Text style={styles.switchEvent}>{EVENT_LABEL[row.event] ?? row.event}</Text>
          <Text style={styles.switchCopy}>
            {row.provider_name}{row.model_identifier ? ` · ${row.model_identifier}` : ""}
            {row.from_label || row.to_label ? ` · ${row.from_label ?? "—"} ← ${row.to_label ?? "مفيش"}` : ""}
            {row.reason_code ? ` · ${row.reason_code}` : ""}
          </Text>
          <Text style={styles.switchTime}>{relativeTime(row.created_at)}</Text>
        </View>)}
      </View> : null}
    </>}

    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 12, padding: 12, gap: 10 },
  heading: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 9 },
  headingCopy: { flex: 1, gap: 3, alignItems: "flex-end" },
  title: { color: colors.textPrimary, fontWeight: "900", fontSize: 14, textAlign: "right" },
  help: { color: colors.textMuted, fontSize: 10, lineHeight: 15, textAlign: "right" },
  refresh: { borderWidth: 1, borderColor: colors.divider, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  refreshText: { color: colors.textSecondary, fontSize: 9, fontWeight: "800" },
  summary: { color: colors.textMuted, fontSize: 9, textAlign: "right", borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 8 },
  providerBlock: { gap: 6 },
  providerName: { color: colors.textSecondary, fontSize: 10, fontWeight: "900", textAlign: "right" },
  keyRow: { borderWidth: 1, borderColor: colors.divider, borderRadius: 8, padding: 8, gap: 3, alignItems: "flex-end" },
  keyHead: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  keyLabel: { color: colors.textPrimary, fontSize: 11, fontWeight: "800" },
  badge: { borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, fontSize: 8, fontWeight: "900", overflow: "hidden" },
  badgeOk: { color: colors.success, borderWidth: 1, borderColor: colors.success },
  badgeOff: { color: colors.error, borderWidth: 1, borderColor: colors.error },
  keyMeta: { color: colors.textMuted, fontSize: 8, textAlign: "right" },
  liveLine: { color: colors.primary, fontWeight: "800" },
  switchRow: { flexDirection: "row-reverse", alignItems: "center", gap: 6, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 5 },
  switchEvent: { color: colors.primary, fontSize: 8, fontWeight: "900" },
  switchCopy: { flex: 1, color: colors.textMuted, fontSize: 8, textAlign: "right" },
  switchTime: { color: colors.textMuted, fontSize: 8 },
  empty: { color: colors.textMuted, fontSize: 9, textAlign: "right" },
  error: { color: colors.error, fontSize: 10, textAlign: "right" },
});
