import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useAuth } from "../auth/auth-provider";
import { supabase } from "../../lib/supabase/client";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";
import { loadSkillsCatalog, SKILLS_CATALOG_IS_FIXTURE, type CatalogView } from "./skills-catalog";
import { connectOutcomeMessage, connectTargetFor, type ConnectToolkit } from "./skill-connect";
import { integrationService } from "../integrations/integration-service";

type SkillStatus = "pending" | "active" | "archived";
type SkillItem = {
  id: string;
  name: string;
  description: string;
  trigger_examples: unknown[];
  steps: unknown[];
  source_kind: "conversation" | "agent_task";
  status: SkillStatus;
  confidence: number;
  created_at: string;
};

type Tab = "catalog" | "learned";

export default function SkillRegistryScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const { show } = useToast();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [tab, setTab] = useState<Tab>("catalog");
  const [items, setItems] = useState<SkillItem[]>([]);
  const [filter, setFilter] = useState<SkillStatus>("pending");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<CatalogView | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [connecting, setConnecting] = useState<ConnectToolkit | null>(null);
  const connectionLock = useRef(false);

  const loadCatalog = useCallback(async (isActive: () => boolean = () => true) => {
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const view = await loadSkillsCatalog();
      if (!isActive()) return;
      setCatalog(view);
      setExpanded((current) => {
        if (Object.keys(current).length > 0) return current;
        const first = view.families.find((family) => family.total > 0);
        return first ? { [first.key]: true } : {};
      });
    } catch {
      if (isActive()) setCatalogError(isArabic ? "تعذر تحميل قائمة المهارات الآن." : "Could not load the skill list right now.");
    } finally {
      if (isActive()) setCatalogLoading(false);
    }
  }, [isArabic]);

  const loadSkills = useCallback(async (refresh = false, isActive: () => boolean = () => true) => {
    if (!user?.id) {
      if (isActive()) { setItems([]); setLoading(false); }
      return;
    }
    if (refresh) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const { data, error: queryError } = await supabase
        .from("user_learned_skills")
        .select("id,name,description,trigger_examples,steps,source_kind,status,confidence,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (queryError) throw queryError;
      if (isActive()) setItems(Array.isArray(data) ? data as SkillItem[] : []);
    } catch {
      if (isActive()) setError(isArabic ? "تعذر تحميل المهارات. تحقق من الاتصال وحاول مرة أخرى." : "Could not load skills. Check your connection and try again.");
    } finally {
      if (isActive()) { setLoading(false); setRefreshing(false); }
    }
  }, [user?.id, isArabic]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void loadSkills(false, () => active);
    return () => { active = false; };
  }, [loadSkills]));

  useFocusEffect(useCallback(() => {
    let active = true;
    void loadCatalog(() => active);
    return () => { active = false; };
  }, [loadCatalog]));

  const refreshAll = () => {
    void loadCatalog();
    void loadSkills(true);
  };

  /**
   * Start the connection for one service, then come back to this screen and re-read the catalog.
   * The re-read is what turns the row from grey to available; the message is written after it, from
   * the answer the catalog actually gave, so it can never claim a connection the server has not
   * confirmed.
   */
  const connectService = async (toolkit: ConnectToolkit, target: ReturnType<typeof connectTargetFor>) => {
    if (!target || connectionLock.current) return;
    connectionLock.current = true;
    setConnecting(toolkit);
    try {
      const opened = await integrationService.openConnectFlow(toolkit);
      const view = await loadSkillsCatalog().catch(() => null);
      if (view) setCatalog(view);
      const connected = view
        ? view.families.flatMap((family) => family.skills).some((skill) => skill.connectToolkit === toolkit && skill.available)
        : false;
      show(connectOutcomeMessage(connected && opened, target, isArabic), connected && opened ? "success" : "info");
    } catch {
      show(isArabic ? `تعذّر بدء ربط ${target.label}. جرّب تاني.` : `Could not start the ${target.label} connection. Try again.`, "error");
    } finally {
      connectionLock.current = false;
      setConnecting(null);
    }
  };

  const updateStatus = async (item: SkillItem, status: SkillStatus) => {
    if (!user?.id || busyId) return;
    setBusyId(item.id);
    try {
      const { data, error: updateError } = await supabase.from("user_learned_skills")
        .update({ status }).eq("id", item.id).eq("user_id", user.id).select("id").maybeSingle();
      if (updateError) throw updateError;
      if (!data) throw new Error("skill_update_not_confirmed");
      setItems((current) => current.map((skill) => skill.id === item.id ? { ...skill, status } : skill));
      show(status === "active"
        ? (isArabic ? "تم تفعيل المهارة، وسيستخدمها Solina عند صلتها بطلبك." : "Skill activated. Solina may use it when relevant.")
        : (isArabic ? "تم تحديث حالة المهارة." : "Skill status updated."), "success");
    } catch {
      show(isArabic ? "تعذر تحديث المهارة. حاول مرة أخرى." : "Could not update the skill. Try again.", "error");
    } finally { setBusyId(null); }
  };

  const deleteSkill = (item: SkillItem) => {
    Alert.alert(
      isArabic ? "حذف المهارة؟" : "Delete skill?",
      isArabic ? "لن يمكن استعادة هذه المهارة بعد حذفها." : "This skill cannot be recovered after deletion.",
      [
        { text: isArabic ? "إلغاء" : "Cancel", style: "cancel" },
        { text: isArabic ? "حذف" : "Delete", style: "destructive", onPress: () => { void (async () => {
          if (!user?.id || busyId) return;
          setBusyId(item.id);
          try {
            const { error: deleteError } = await supabase.from("user_learned_skills")
              .delete().eq("id", item.id).eq("user_id", user.id);
            if (deleteError) throw deleteError;
            setItems((current) => current.filter((skill) => skill.id !== item.id));
            show(isArabic ? "تم حذف المهارة." : "Skill deleted.", "success");
          } catch {
            show(isArabic ? "تعذر حذف المهارة." : "Could not delete the skill.", "error");
          } finally { setBusyId(null); }
        })(); } },
      ],
    );
  };

  const visibleItems = items.filter((item) => item.status === filter);
  const statusLabel = (status: SkillStatus) => status === "pending"
    ? (isArabic ? "بانتظار مراجعتك" : "Needs your review")
    : status === "active" ? (isArabic ? "مفعّلة" : "Active") : (isArabic ? "مؤرشفة" : "Archived");
  const stepLabel = (step: unknown) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) return "";
    const value = step as Record<string, unknown>;
    return [value.tool, value.label, value.summary, value.instruction].filter((part) => typeof part === "string" && part.trim()).join(" — ").slice(0, 300);
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerButton} accessibilityRole="button" accessibilityLabel={isArabic ? "رجوع" : "Back"}>
          <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{isArabic ? "مهارات Solina" : "Solina skills"}</Text>
        <TouchableOpacity onPress={refreshAll} style={styles.headerButton} accessibilityRole="button" accessibilityLabel={isArabic ? "تحديث" : "Refresh"} disabled={refreshing || loading || catalogLoading}>
          {refreshing || catalogLoading ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="refresh" size={20} color={colors.textPrimary} />}
        </TouchableOpacity>
      </View>

      <View style={styles.tabs}>
        <TouchableOpacity onPress={() => setTab("catalog")} style={[styles.tab, tab === "catalog" && styles.tabSelected]} accessibilityRole="button" accessibilityState={{ selected: tab === "catalog" }}>
          <Text style={[styles.tabText, tab === "catalog" && styles.tabSelectedText]}>{isArabic ? "المهارات المتاحة" : "Available skills"}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setTab("learned")} style={[styles.tab, tab === "learned" && styles.tabSelected]} accessibilityRole="button" accessibilityState={{ selected: tab === "learned" }}>
          <Text style={[styles.tabText, tab === "learned" && styles.tabSelectedText]}>{isArabic ? "مهارات متعلَّمة" : "Learned"}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        {tab === "catalog" ? (
          <>
            <View style={styles.notice}>
              <Text style={styles.noticeTitle}>{isArabic ? "ما يستطيع Solina عمله الآن" : "What Solina can do now"}</Text>
              <Text style={styles.noticeBody}>{isArabic
                ? "هذه هي المهارات المسجّلة في المنصة نفسها، مقسّمة على عائلات. المتاح منها جاهز للاستخدام، وغير المتاح مكتوب بجانبه سبب واضح."
                : "These are the skills registered on the platform itself, grouped by family. The available ones are ready to use; each unavailable one says why."}</Text>
              {catalog ? (
                <Text style={styles.noticeFoot}>{isArabic
                  ? `${catalog.counts.available} من ${catalog.counts.total} مهارة متاحة الآن.`
                  : `${catalog.counts.available} of ${catalog.counts.total} skills available right now.`}</Text>
              ) : null}
            </View>

            {SKILLS_CATALOG_IS_FIXTURE ? (
              <View style={styles.fixtureBanner}>
                <Ionicons name="information-circle-outline" size={14} color={colors.textMuted} />
                <Text style={styles.fixtureText}>{isArabic
                  ? "هذه قائمة محفوظة من الخادم، وليست قراءة حيّة الآن."
                  : "This list is a saved copy from the server, not a live read right now."}</Text>
              </View>
            ) : null}

            {catalogLoading && !catalog ? <View style={styles.state}><ActivityIndicator color={colors.primary} /><Text style={styles.stateText}>{isArabic ? "جارٍ تحميل المهارات…" : "Loading skills…"}</Text></View> : null}
            {!catalogLoading && catalogError ? <View style={styles.state}><Text style={styles.error}>{catalogError}</Text><TouchableOpacity onPress={() => void loadCatalog()} style={styles.retryButton}><Text style={styles.retryText}>{isArabic ? "إعادة المحاولة" : "Try again"}</Text></TouchableOpacity></View> : null}

            {catalog?.families.map((family) => {
              const open = expanded[family.key] === true;
              return (
                <View key={family.key} style={styles.familyCard}>
                  <TouchableOpacity
                    onPress={() => setExpanded((current) => ({ ...current, [family.key]: !open }))}
                    style={styles.familyHeader}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    accessibilityLabel={isArabic ? family.labelAr : family.labelEn}
                  >
                    <View style={styles.familyHeading}>
                      <Text style={styles.familyTitle}>{isArabic ? family.labelAr : family.labelEn}</Text>
                      <Text style={styles.familyCount}>{family.available}/{family.total}</Text>
                    </View>
                    <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                  {open ? (
                    <View style={styles.familyBody}>
                      {family.skills.map((skill) => (
                        <View key={skill.id} style={[styles.skillRow, !skill.available && styles.skillRowUnavailable]}>
                          <View style={styles.skillHeading}>
                            <Text style={[styles.skillName, !skill.available && styles.skillNameUnavailable]}>{skill.title}</Text>
                            <View style={[styles.badge, skill.available ? styles.badgeOn : styles.badgeOff]}>
                              <Text style={[styles.badgeText, skill.available ? styles.badgeTextOn : styles.badgeTextOff]}>
                                {skill.available ? (isArabic ? "متاحة" : "Available") : (isArabic ? "غير متاحة" : "Unavailable")}
                              </Text>
                            </View>
                          </View>
                          <Text style={[styles.description, !skill.available && styles.descriptionUnavailable]}>{skill.description}</Text>
                          {!skill.available && skill.reasonAr ? (
                            <View style={styles.reasonRow}>
                              <Ionicons name="lock-closed-outline" size={13} color={colors.textMuted} />
                              <Text style={styles.reasonText}>{skill.reasonAr}</Text>
                            </View>
                          ) : null}
                          {(() => {
                            const target = connectTargetFor(skill, isArabic);
                            if (!target) return null;
                            const busy = connecting === target.toolkit;
                            return (
                              <TouchableOpacity
                                disabled={connecting !== null}
                                onPress={() => void connectService(target.toolkit, target)}
                                style={styles.connectAction}
                                accessibilityRole="button"
                                accessibilityLabel={`${target.action} - ${target.label}`}
                              >
                                {busy ? <ActivityIndicator size="small" color={colors.onPrimary} /> : (
                                  <>
                                    <Ionicons name="link-outline" size={13} color={colors.onPrimary} />
                                    <Text style={styles.connectActionText}>{target.action}</Text>
                                  </>
                                )}
                              </TouchableOpacity>
                            );
                          })()}
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </>
        ) : (
          <>
            <View style={styles.notice}>
              <Text style={styles.noticeTitle}>{isArabic ? "كيف يتعلم Solina المهارات؟" : "How Solina learns skills"}</Text>
              <Text style={styles.noticeBody}>{isArabic
                ? "يتعلم من الطرق التي تعلّمه إياها صراحة في المحادثة، ويقترح مهارات من مهام الوكيل الناجحة. المهارات الجديدة تظل معلّقة حتى توافق عليها."
                : "Solina can learn methods you explicitly teach in chat and propose skills from successful Agent tasks. New skills stay pending until you approve them."}</Text>
              <Text style={styles.noticeFoot}>{isArabic
                ? "المهارة النشطة تساعد في تنظيم الخطوات فقط؛ لا تمنح صلاحيات أو وصولًا للتطبيقات ولا تتجاوز موافقتك على الإجراءات."
                : "An active skill only guides the workflow. It never grants permissions, app access, or bypasses your approval for actions."}</Text>
            </View>

            <View style={styles.filters}>
              {(["pending", "active", "archived"] as const).map((status) => (
                <TouchableOpacity key={status} onPress={() => setFilter(status)} style={[styles.filterButton, filter === status && styles.filterSelected]} accessibilityRole="button" accessibilityState={{ selected: filter === status }}>
                  <Text style={[styles.filterText, filter === status && styles.filterSelectedText]}>{statusLabel(status)}</Text>
                  <Text style={[styles.filterCount, filter === status && styles.filterSelectedText]}>{items.filter((item) => item.status === status).length}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {loading ? <View style={styles.state}><ActivityIndicator color={colors.primary} /><Text style={styles.stateText}>{isArabic ? "جارٍ تحميل المهارات…" : "Loading skills…"}</Text></View> : null}
            {!loading && error ? <View style={styles.state}><Text style={styles.error}>{error}</Text><TouchableOpacity onPress={() => void loadSkills()} style={styles.retryButton}><Text style={styles.retryText}>{isArabic ? "إعادة المحاولة" : "Try again"}</Text></TouchableOpacity></View> : null}
            {!loading && !error && visibleItems.length === 0 ? <View style={styles.state}><Ionicons name="sparkles-outline" size={28} color={colors.textMuted} /><Text style={styles.stateText}>{filter === "pending" ? (isArabic ? "لا توجد مهارات جديدة للمراجعة حتى الآن." : "No new skills to review yet.") : filter === "active" ? (isArabic ? "لا توجد مهارات مفعّلة بعد." : "No active skills yet.") : (isArabic ? "لا توجد مهارات مؤرشفة." : "No archived skills.")}</Text></View> : null}

            {visibleItems.map((item) => (
              <View key={item.id} style={styles.skillCard}>
                <View style={styles.skillHeading}>
                  <Text style={styles.skillName}>{item.name}</Text>
                  <Text style={[styles.status, item.status === "active" && styles.statusActive]}>{statusLabel(item.status)}</Text>
                </View>
                <Text style={styles.description}>{item.description}</Text>
                <Text style={styles.source}>{item.source_kind === "agent_task" ? (isArabic ? "مستخلصة من مهمة وكيل ناجحة" : "Learned from a successful Agent task") : (isArabic ? "من تعليماتك في المحادثة" : "From your chat instruction")}</Text>
                {Array.isArray(item.steps) && item.steps.length ? (
                  <View style={styles.steps}>
                    <Text style={styles.stepsTitle}>{isArabic ? "الخطوات المقترحة" : "Suggested steps"}</Text>
                    {item.steps.slice(0, 6).map((step, index) => <Text key={index} style={styles.stepText}>{index + 1}. {stepLabel(step) || (isArabic ? "خطوة محفوظة" : "Saved step")}</Text>)}
                  </View>
                ) : null}
                <View style={styles.actions}>
                  {item.status !== "active" ? <TouchableOpacity disabled={busyId === item.id} onPress={() => void updateStatus(item, "active")} style={styles.primaryAction}>
                    {busyId === item.id ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={styles.primaryActionText}>{isArabic ? "تفعيل المهارة" : "Activate skill"}</Text>}
                  </TouchableOpacity> : <TouchableOpacity disabled={busyId === item.id} onPress={() => void updateStatus(item, "archived")} style={styles.secondaryAction}><Text style={styles.secondaryActionText}>{isArabic ? "أرشفة" : "Archive"}</Text></TouchableOpacity>}
                  <TouchableOpacity disabled={busyId === item.id} onPress={() => void deleteSkill(item)} style={styles.deleteAction}><Text style={styles.deleteText}>{isArabic ? "حذف" : "Delete"}</Text></TouchableOpacity>
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  const align = isArabic ? "right" as const : "left" as const;
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    root: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12, maxWidth: 900, width: "100%", alignSelf: "center" },
    header: { minHeight: 54, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: colors.divider },
    headerButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    headerTitle: { color: colors.textPrimary, fontSize: 17, fontWeight: "800" },
    tabs: { flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingTop: 10 },
    tab: { flex: 1, minHeight: 38, borderRadius: 10, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
    tabSelected: { backgroundColor: colors.primary },
    tabText: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
    tabSelectedText: { color: colors.onPrimary },
    notice: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 14, padding: 14, gap: 8 },
    noticeTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: "800", textAlign: align },
    noticeBody: { color: colors.textSecondary, fontSize: 12, lineHeight: 19, textAlign: align },
    noticeFoot: { color: colors.textMuted, fontSize: 11, lineHeight: 18, textAlign: align },
    fixtureBanner: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4 },
    fixtureText: { color: colors.textMuted, fontSize: 10.5, lineHeight: 16, flex: 1, textAlign: align },
    familyCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 14, overflow: "hidden" },
    familyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 13, gap: 10 },
    familyHeading: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
    familyTitle: { color: colors.textPrimary, fontSize: 14, fontWeight: "800", flex: 1, textAlign: align },
    familyCount: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
    familyBody: { borderTopWidth: 1, borderTopColor: colors.divider, paddingHorizontal: 12, paddingBottom: 10, paddingTop: 4 },
    skillRow: { paddingVertical: 10, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.divider },
    skillRowUnavailable: { opacity: 0.6 },
    skillHeading: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
    skillName: { color: colors.textPrimary, fontSize: 13, fontWeight: "800", flex: 1, textAlign: align },
    skillNameUnavailable: { color: colors.textSecondary },
    badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
    badgeOn: { backgroundColor: colors.background },
    badgeOff: { backgroundColor: colors.background },
    badgeText: { fontSize: 9, fontWeight: "800" },
    badgeTextOn: { color: colors.success },
    badgeTextOff: { color: colors.textMuted },
    description: { color: colors.textSecondary, fontSize: 11.5, lineHeight: 18, textAlign: align },
    descriptionUnavailable: { color: colors.textMuted },
    reasonRow: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.background, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7 },
    reasonText: { color: colors.textSecondary, fontSize: 11, lineHeight: 17, flex: 1, textAlign: align },
    connectAction: { alignSelf: isArabic ? "flex-start" : "flex-start", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 34, paddingHorizontal: 12, borderRadius: 9, backgroundColor: colors.primary },
    connectActionText: { color: colors.onPrimary, fontSize: 11, fontWeight: "800" },
    filters: { flexDirection: "row", gap: 6 },
    filterButton: { flex: 1, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 10, backgroundColor: colors.surface, alignItems: "center", gap: 4 },
    filterSelected: { backgroundColor: colors.primary },
    filterText: { color: colors.textSecondary, fontSize: 11, fontWeight: "700", textAlign: "center" },
    filterSelectedText: { color: colors.onPrimary },
    filterCount: { color: colors.textMuted, fontSize: 10, fontWeight: "700" },
    skillCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 14, padding: 14, gap: 10 },
    status: { color: colors.warning, fontSize: 10, fontWeight: "700" },
    statusActive: { color: colors.success },
    source: { color: colors.textMuted, fontSize: 10, textAlign: align },
    steps: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 9, gap: 6 },
    stepsTitle: { color: colors.textPrimary, fontSize: 11, fontWeight: "800", textAlign: align },
    stepText: { color: colors.textSecondary, fontSize: 11, lineHeight: 17, textAlign: align },
    actions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 2 },
    primaryAction: { minWidth: 112, minHeight: 36, paddingHorizontal: 12, borderRadius: 9, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
    primaryActionText: { color: colors.onPrimary, fontSize: 11, fontWeight: "800" },
    secondaryAction: { minHeight: 36, paddingHorizontal: 12, borderRadius: 9, backgroundColor: colors.background, alignItems: "center", justifyContent: "center" },
    secondaryActionText: { color: colors.textPrimary, fontSize: 11, fontWeight: "700" },
    deleteAction: { minHeight: 36, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
    deleteText: { color: colors.error, fontSize: 11, fontWeight: "700" },
    state: { alignItems: "center", justifyContent: "center", paddingVertical: 28, gap: 10 },
    stateText: { color: colors.textSecondary, fontSize: 12, textAlign: "center" },
    error: { color: colors.error, fontSize: 12, textAlign: "center" },
    retryButton: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 9, backgroundColor: colors.surface },
    retryText: { color: colors.primary, fontSize: 12, fontWeight: "800" },
  });
}
