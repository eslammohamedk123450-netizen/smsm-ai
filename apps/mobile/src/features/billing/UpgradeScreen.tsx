import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { supabase } from "../../lib/supabase/client";
import { useAuth } from "../auth/auth-provider";
import { resolvePlansView, type Feature, type Plan } from "./plans-view";

const PLAN_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = { free: "sparkles-outline", basic: "leaf-outline", standard: "leaf-outline", lite: "flash-outline", pro: "rocket-outline", max: "diamond-outline", ultra: "infinite-outline", ultra_team: "people-outline" };
const planKey = (name: string) => {
  const value = name.trim().toLowerCase();
  if (value.includes("free")) return "free";
  if (value.includes("ultra team") || value.includes("ultra_team") || value === "team") return "ultra_team";
  if (value.includes("max")) return "max";
  if (value.includes("ultra")) return "ultra";
  if (value.includes("pro")) return "pro";
  if (value.includes("lite")) return "lite";
  return "free";
};

export default function UpgradeScreen() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const router = useRouter();
  const { user } = useAuth();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [currentTier, setCurrentTier] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const [plansInitial, featuresResult, tierResult] = await Promise.all([
        supabase.from("subscription_plans").select("id,name,tier_key,description,price,currency,billing_period,monthly_credits,daily_credits,max_requests,sort_order").eq("is_active", true).order("sort_order").limit(20),
        supabase.from("subscription_plan_features").select("id,plan_id,title,value,sort_order").eq("is_active", true).order("sort_order").limit(200),
        user ? supabase.rpc("suly_effective_subscription_tier", { p_user_id: user.id }) : Promise.resolve({ data: "free", error: null }),
      ]);
      let plansResult = plansInitial;
      if (plansResult.error) {
        const legacyPlans = await supabase.from("subscription_plans").select("id,name,description,price,currency,billing_period,monthly_credits,daily_credits,max_requests,sort_order").eq("is_active", true).order("sort_order").limit(20);
        if (!legacyPlans.error) plansResult = { ...legacyPlans, data: (legacyPlans.data ?? []).map((plan) => ({ ...plan, tier_key: planKey(plan.name) })) } as unknown as typeof plansResult;
      }
      // The plans are the screen; the feature bullets and the current-tier check
      // are secondary reads and must not take the whole screen down.
      const view = resolvePlansView({
        plans: { data: (plansResult.data ?? null) as Plan[] | null, error: plansResult.error },
        features: { data: (featuresResult.data ?? null) as Feature[] | null, error: featuresResult.error },
        tier: { data: typeof tierResult.data === "string" ? tierResult.data : null, error: tierResult.error },
        isArabic,
      });
      setPlans(view.plans);
      setFeatures(view.features);
      setCurrentTier(view.currentTier);
      setError(view.error);
      setNotice(view.notice);
    } catch {
      setPlans([]);
      setFeatures([]);
      setCurrentTier(null);
      setNotice(null);
      setError(isArabic ? "تعذر الاتصال بخدمة الباقات. تحقق من الاتصال ثم أعد المحاولة." : "Could not reach the plans service. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [user, isArabic]);
  useEffect(() => { void load(); }, [load]);

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <View style={styles.header}><Pressable onPress={() => router.back()}><Text style={styles.back}>{isArabic ? "رجوع" : "Back"}</Text></Pressable><View style={styles.headerTitle}><Ionicons name="card-outline" size={25} color={colors.primary} /><Text style={styles.title}>{isArabic ? "الباقات والترقية" : "Plans & upgrades"}</Text></View></View>
    <Text style={styles.subtitle}>{isArabic ? "الباقة تحدد الرصيد والمميزات والحدود فقط. يمكنك استخدام النماذج المتاحة كلها، ويُحسب الاستهلاك حسب النموذج والاستخدام الفعلي." : "Your plan defines credits, features and limits only. All available models can be used; charges depend on the model and actual usage."}</Text>
    {loading ? <ActivityIndicator color={colors.primary} /> : error ? <View style={styles.errorState}>
      <Text style={styles.error} accessibilityRole="alert">{error}</Text>
      <Pressable onPress={() => void load()} style={styles.retryButton} accessibilityRole="button">
        <Ionicons name="refresh-outline" size={16} color={colors.onPrimary} />
        <Text style={styles.retryText}>{isArabic ? "إعادة المحاولة" : "Try again"}</Text>
      </Pressable>
    </View> : <>
      {notice ? <Text style={styles.notice} accessibilityRole="alert">{notice}</Text> : null}
      {plans.map((plan) => {
      const key = plan.tier_key || planKey(plan.name);
      const current = currentTier === key;
      return <View key={plan.id} style={[styles.plan, current && styles.currentPlan]}>
        <View style={styles.planHeader}><View style={styles.planIdentity}><View style={styles.iconWrap}><Ionicons name={PLAN_ICONS[key] ?? "layers-outline"} size={25} color={colors.primary} /></View><Text style={styles.planName}>{plan.name}</Text></View><Text style={styles.price}>{plan.price === 0 ? (isArabic ? "مجانية" : "Free") : `${plan.price} ${plan.currency}`}</Text></View>
        {current ? <Text style={styles.currentBadge}>{isArabic ? "باقتك الحالية" : "Current plan"}</Text> : null}
        <Text style={styles.description}>{(isArabic ? (plan.description ?? "باقة مناسبة لاستخدامك") : key === "max" ? "For advanced work, deep analysis, and multi-step tasks." : key === "pro" ? "For coding, research, and complex everyday work." : "For everyday chats, questions, and writing.")}</Text>
        <Text style={styles.meta}>{isArabic ? `مستوى الخدمة: ${key === "ultra_team" ? "Ultra Team" : key.toUpperCase()}` : `Service level: ${key === "ultra_team" ? "Ultra Team" : key.toUpperCase()}`}</Text>
        <Text style={styles.meta}>{isArabic ? `الرصيد الشهري: ${Number(plan.monthly_credits ?? 0).toLocaleString("ar-EG")} · المهام: ${plan.max_requests.toLocaleString("ar-EG")}` : `Monthly credits: ${Number(plan.monthly_credits ?? 0).toLocaleString("en-US")} · Tasks: ${plan.max_requests.toLocaleString("en-US")}`}</Text>
        <View style={styles.features}>{features.filter((feature) => feature.plan_id === plan.id).map((feature) => <View key={feature.id} style={styles.feature}><Ionicons name="checkmark-circle" size={17} color={colors.primary} /><Text style={styles.featureValue}><Text style={styles.featureTitle}>{feature.title}: </Text>{feature.value}</Text></View>)}</View>
        <Pressable disabled={current || plan.price === 0} style={[styles.action, (current || plan.price === 0) && styles.disabled]}><Text style={styles.actionText}>{current ? (isArabic ? "باقتك الحالية" : "Current plan") : plan.price === 0 ? (isArabic ? "الباقة المجانية" : "Free plan") : (isArabic ? "الشراء غير متاح حاليًا" : "Purchase unavailable")}</Text></Pressable>
        {plan.price > 0 && !current ? <Text style={styles.purchaseNotice}>{isArabic ? "عرض الباقة متاح للمراجعة فقط. لا توجد وسيلة دفع أو ترقية مفعّلة حاليًا، ولن يتم خصم أي مبلغ من هذا الزر." : "Plan details are shown for review only. Checkout and upgrades are not enabled; this control will not charge you."}</Text> : null}
      </View>;
      })}
    </>}
  </ScrollView>;
}

const createStyles = (colors: ThemePalette, isArabic: boolean) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { padding: 18, gap: 14, paddingBottom: 40 }, errorState: { gap: 10, padding: 14, borderWidth: 1, borderColor: colors.error, borderRadius: 14, backgroundColor: colors.surface }, retryButton: { minHeight: 42, alignSelf: "flex-start", flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.primary }, retryText: { color: colors.onPrimary, fontSize: 12, fontWeight: "700" }, header: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" }, headerTitle: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 9 }, title: { color: colors.textPrimary, fontSize: 24, fontWeight: "800" }, back: { color: colors.primary, fontWeight: "700" }, subtitle: { color: colors.textSecondary, textAlign: isArabic ? "right" : "left", lineHeight: 22 }, error: { color: colors.error, textAlign: isArabic ? "right" : "left" }, notice: { color: colors.textMuted, fontSize: 12, lineHeight: 18, textAlign: isArabic ? "right" : "left" }, purchaseNotice: { color: colors.textMuted, fontSize: 11, lineHeight: 17, textAlign: isArabic ? "right" : "left" }, plan: { backgroundColor: colors.surface, borderColor: colors.divider, borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 }, currentPlan: { borderColor: colors.primary, borderWidth: 2 }, planHeader: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" }, planIdentity: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 9 }, iconWrap: { width: 43, height: 43, borderRadius: 14, backgroundColor: colors.surfaceElevated, alignItems: "center", justifyContent: "center" }, planName: { color: colors.textPrimary, fontSize: 20, fontWeight: "800" }, price: { color: colors.primary, fontSize: 16, fontWeight: "800" }, currentBadge: { alignSelf: "flex-end", color: colors.primary, fontWeight: "700", fontSize: 12 }, description: { color: colors.textSecondary, textAlign: isArabic ? "right" : "left", lineHeight: 20 }, meta: { color: colors.textMuted, textAlign: isArabic ? "right" : "left", fontSize: 12, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 9 }, features: { gap: 8 }, feature: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: 7 }, featureTitle: { color: colors.textPrimary, fontWeight: "700" }, featureValue: { color: colors.textSecondary, fontSize: 12, fontWeight: "600", flex: 1, textAlign: isArabic ? "right" : "left", lineHeight: 19 }, action: { minHeight: 44, borderRadius: 14, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, marginTop: 3 }, disabled: { opacity: 0.55 }, actionText: { color: colors.onPrimary, fontWeight: "700" },
});
