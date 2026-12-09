import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { BottomSheet } from "../../components/ui/BottomSheet";
import { useToast } from "../../components/ui/Toast";
import { useAuth } from "../auth/auth-provider";
import { supabase } from "../../lib/supabase/client";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";

type MemoryItem = { id: string; content: string; created_at: string };

export default function MemoryStorageScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<MemoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { show } = useToast();

  const loadMemories = useCallback(async (refresh = false, isActive: () => boolean = () => true) => {
    if (!user?.id) {
      if (isActive()) {
        setItems([]);
        setLoading(false);
      }
      return;
    }
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const { data, error: queryError } = await supabase
        .from("agent_memories")
        .select("id,content,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (queryError) throw queryError;
      if (isActive()) setItems(Array.isArray(data) ? data as MemoryItem[] : []);
    } catch {
      if (isActive()) setError(isArabic ? "تعذر تحميل الذاكرة الآن. حاول مرة أخرى." : "Memory could not be loaded. Please try again.");
    } finally {
      if (isActive()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user?.id, isArabic]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void loadMemories(false, () => active);
    return () => { active = false; };
  }, [loadMemories]));

  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleString(isArabic ? "ar-EG" : "en-US", { dateStyle: "medium", timeStyle: "short" });
  };

  // A memory the person cannot remove is one they cannot escape, so the list is
  // deletable and every delete is scoped to their own rows.
  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target || !user?.id || deleting) return;
    setDeleting(true);
    const previous = items;
    setItems((current) => current.filter((item) => item.id !== target.id));
    try {
      const { error: deleteError } = await supabase
        .from("agent_memories")
        .delete()
        .eq("user_id", user.id)
        .eq("id", target.id);
      if (deleteError) throw deleteError;
      setDeleteTarget(null);
      show(isArabic ? "تم حذف الذكرى." : "Memory deleted.", "success");
    } catch {
      setItems(previous);
      setError(isArabic ? "تعذر حذف الذكرى. حاول مرة أخرى." : "Could not delete that memory. Try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton} accessibilityRole="button" accessibilityLabel={isArabic ? "رجوع" : "Back"}>
          <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{isArabic ? "ذاكرة التخزين" : "Memory storage"}</Text>
        <TouchableOpacity onPress={() => void loadMemories(true)} style={styles.refreshButton} accessibilityRole="button" accessibilityLabel={isArabic ? "تحديث" : "Refresh"} disabled={refreshing || loading}>
          {refreshing ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="refresh" size={20} color={colors.textPrimary} />}
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>{isArabic ? "ما الذي يتذكره Solina؟" : "What does Solina remember?"}</Text>
          <Text style={styles.noticeBody}>{isArabic
            ? "هذه قائمة بالذكريات النصية المحفوظة لحسابك لتحسين المحادثات. يتم جلب سجلات حسابك فقط، ولا تُعرض بيانات حسابات أخرى."
            : "This is the list of text memories saved for your account to improve conversations. Only your account records are requested."}</Text>
          <Text style={styles.noticeFoot}>{isArabic
            ? "تقدر تمسح أي ذكرى من القائمة. الذكريات دي جاية من رسايلك إنت، ومفيش حساب تاني بيشوفها."
            : "You can delete any memory in the list. These come from your own messages, and no other account can see them."}</Text>
        </View>

        <View style={styles.countRow}>
          <Text style={styles.sectionTitle}>{isArabic ? "الذكريات المحفوظة" : "Saved memories"}</Text>
          <Text style={styles.count}>{loading ? "—" : items.length.toLocaleString(isArabic ? "ar-EG" : "en-US")}</Text>
        </View>

        {loading ? <View style={styles.state}><ActivityIndicator color={colors.primary} /><Text style={styles.stateText}>{isArabic ? "جارٍ تحميل الذاكرة…" : "Loading memories…"}</Text></View> : null}
        {!loading && error ? (
          <View style={styles.state}>
            <Text style={styles.error}>{error}</Text>
            <TouchableOpacity onPress={() => void loadMemories()} style={styles.retryButton}><Text style={styles.retryText}>{isArabic ? "إعادة المحاولة" : "Try again"}</Text></TouchableOpacity>
          </View>
        ) : null}
        {!loading && !error && items.length === 0 ? (
          <View style={styles.state}><Ionicons name="bulb-outline" size={28} color={colors.textMuted} /><Text style={styles.stateText}>{isArabic ? "لا توجد ذكريات محفوظة حتى الآن." : "No saved memories yet."}</Text></View>
        ) : null}
        {!loading && !error ? items.map((item) => (
          <View key={item.id} style={styles.memoryCard}>
            <Text style={styles.memoryContent}>{item.content}</Text>
            <View style={styles.memoryFooter}>
              <Text style={styles.memoryDate}>{formatDate(item.created_at)}</Text>
              <TouchableOpacity onPress={() => setDeleteTarget(item)} style={styles.memoryDelete} accessibilityRole="button" accessibilityLabel={isArabic ? "امسح الذكرى" : "Delete this memory"}>
                <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          </View>
        )) : null}
        {!loading && items.length === 100 ? <Text style={styles.limitNote}>{isArabic ? "يُعرض أحدث 100 سجل فقط في هذه الصفحة." : "Only the latest 100 records are shown on this page."}</Text> : null}
      </ScrollView>

      <BottomSheet visible={deleteTarget !== null} title={isArabic ? "حذف الذكرى؟" : "Delete this memory?"} onClose={() => setDeleteTarget(null)}>
        <Text style={styles.sheetText}>{deleteTarget?.content}</Text>
        <Text style={styles.sheetNote}>
          {isArabic ? "لو حذفتها، المساعد مش هيستخدمها تاني في أي رد." : "Once deleted, the assistant will not use it again in any reply."}
        </Text>
        <View style={styles.sheetActions}>
          <TouchableOpacity onPress={() => setDeleteTarget(null)} style={styles.cancelButton} disabled={deleting}>
            <Text style={styles.cancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void confirmDelete()} style={styles.confirmButton} disabled={deleting}>
            <Text style={styles.confirmText}>{deleting ? (isArabic ? "جارٍ الحذف…" : "Deleting…") : (isArabic ? "امسح" : "Delete")}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheet>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    root: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12, maxWidth: 900, width: "100%", alignSelf: "center" },
    header: { minHeight: 54, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: colors.divider },
    backButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    refreshButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    headerTitle: { color: colors.textPrimary, fontSize: 17, fontWeight: "800" },
    notice: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 14, padding: 14, gap: 8 },
    noticeTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
    noticeBody: { color: colors.textSecondary, fontSize: 12, lineHeight: 19, textAlign: isArabic ? "right" : "left" },
    noticeFoot: { color: colors.textMuted, fontSize: 11, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    countRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2 },
    sectionTitle: { color: colors.textPrimary, fontSize: 14, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
    count: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
    memoryCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 12, padding: 14, gap: 10 },
    memoryFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    memoryDelete: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
    sheetText: { color: colors.textPrimary, fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
    sheetNote: { color: colors.textMuted, fontSize: 11, lineHeight: 18, marginTop: 8, textAlign: isArabic ? "right" : "left" },
    sheetActions: { flexDirection: isArabic ? "row-reverse" : "row", gap: 10, marginTop: 18 },
    cancelButton: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center" },
    cancelText: { color: colors.textPrimary, fontSize: 12, fontWeight: "700" },
    confirmButton: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
    confirmText: { color: colors.onPrimary, fontSize: 12, fontWeight: "800" },
    memoryContent: { color: colors.textPrimary, fontSize: 13, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
    memoryDate: { color: colors.textMuted, fontSize: 10, textAlign: isArabic ? "right" : "left" },
    state: { alignItems: "center", justifyContent: "center", paddingVertical: 28, gap: 10 },
    stateText: { color: colors.textSecondary, fontSize: 12, textAlign: "center" },
    error: { color: colors.error, fontSize: 12, textAlign: "center" },
    retryButton: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 9, backgroundColor: colors.surface },
    retryText: { color: colors.primary, fontSize: 12, fontWeight: "800" },
    limitNote: { color: colors.textMuted, fontSize: 10, textAlign: "center" },
  });
}
