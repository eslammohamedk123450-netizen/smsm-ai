import { useEffect, useMemo, useState } from "react";
import { Link, useLocalSearchParams, usePathname } from "expo-router";
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { adminService, type PricingPlan, type PricingFeature } from "./admin-service";
import { providerPresets, findPreset, type ProviderPreset } from "./provider-presets";
import { confirmAdminAction } from "./admin-confirm";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { GmailModelPickerCard } from "./GmailModelPickerCard";
import { ModelPricingAdminCard } from "./ModelPricingAdminCard";

type ProviderRow = { id: number; name: string; provider_type: string; base_url: string | null; enabled: boolean; last_test_status: string | null };
type ModelRow = {
  id: number;
  provider_id: number;
  name: string;
  provider_name: string;
  provider_type?: string;
  provider_enabled?: boolean;
  model_identifier: string;
  enabled: boolean;
  priority: number;
  context_window: number | null;
  routing_group: string;
  allowed_tiers: string[] | null;
  capabilities_json?: string | Record<string, unknown> | null;
  task_roles?: string[] | null;
  response_timeout_ms: number;
  restriction_failure_threshold: number;
  restriction_window_minutes: number;
  health: { auto_restricted?: boolean; consecutive_failures?: number; restriction_reason?: string | null; last_status?: string | null; total_attempts?: number; successful_attempts?: number; average_latency_ms?: number | null } | null;
  probe: { consecutive_scheduled_failures?: number; consecutive_scheduled_successes?: number; last_scheduled_status?: string | null; last_scheduled_at?: string | null; last_error_code?: string | null } | null;
};
type ModelPriceSummary = { provider_input_cost_egp_per_million: number; provider_output_cost_egp_per_million: number; selling_input_egp_per_million: number; selling_output_egp_per_million: number; currency: string; price_version: number };
type AttemptRow = { attempt_status: string; duration_ms: number | null; error_code: string | null; error_reason: string | null; created_at: string };
type ProbeLogRow = { run_type: "manual" | "scheduled"; status: "success" | "error" | "skipped"; duration_ms: number; error_code: string | null; checked_at: string; model_name: string; provider_name: string };
type UserRow = { id: string; email: string; full_name: string | null; subscription_tier: string | null; is_banned: boolean; balance: number; reserved_balance: number };
type TransactionRow = { id?: string; user_id?: string; event_type: string; amount: number; balance_delta?: number; balance_after: number; actual_cost?: number | null; input_tokens?: number; output_tokens?: number; model_id?: number | null; source?: string; reason?: string | null; created_at: string };

type ModelCapabilityKey = "chat" | "vision" | "pdf" | "word" | "video" | "gmail" | "google_drive" | "github";
type ModelCapabilityState = Record<ModelCapabilityKey, boolean>;
const MODEL_CAPABILITY_OPTIONS: Array<[ModelCapabilityKey, string]> = [["chat", "نص"], ["vision", "قراءة الصور"], ["pdf", "PDF"], ["word", "Word / DOCX"], ["video", "فيديو"], ["gmail", "Gmail"], ["google_drive", "Google Drive"], ["github", "GitHub"]];
const MODEL_CAPABILITY_ICONS: Record<ModelCapabilityKey, keyof typeof Ionicons.glyphMap> = { chat: "chatbubble-ellipses-outline", vision: "eye-outline", pdf: "document-text-outline", word: "document-outline", video: "videocam-outline", gmail: "mail-outline", google_drive: "cloud-outline", github: "logo-github" };
const formatModelPrice = (value: number | undefined, currency = "EGP") => value == null || !Number.isFinite(Number(value)) ? "—" : `${Number(value).toLocaleString("en-EG", { maximumFractionDigits: 4 })} ${currency}`;
const MODEL_TASK_ROLE_OPTIONS: Array<[string, string]> = [["general", "عام (كل الأقسام)"], ["chat", "المحادثة"], ["planner", "التخطيط"], ["worker", "التنفيذ"], ["reviewer", "المراجعة"], ["summarizer", "التلخيص"]];
function modelSupportsAgentRole(model: ModelRow, role: string): boolean {
  const roles = model.task_roles?.length ? model.task_roles : ["general"];
  if (roles.includes("general")) return true;
  const normalizedRole = role === "thinker" || role === "coordinator" ? "planner" : role;
  return roles.includes(normalizedRole) || (normalizedRole === "worker" && roles.includes("executor"));
}

function parseModelCapabilityState(value: unknown): ModelCapabilityState {
  let parsed: Record<string, unknown> = {};
  if (typeof value === "string") { try { const result = JSON.parse(value); if (result && typeof result === "object" && !Array.isArray(result)) parsed = result as Record<string, unknown>; } catch { /* Use safe text-only defaults. */ } }
  else if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  return { chat: parsed.chat !== false, vision: parsed.vision === true, pdf: parsed.pdf === true, word: parsed.word === true, video: parsed.video === true, gmail: parsed.gmail === true, google_drive: parsed.google_drive === true, github: parsed.github === true };
}

const PAGE_TITLE_EN: Record<string, string> = {
  "مزودو الخدمة": "Providers",
  "كتالوج النماذج النصية": "Text model catalog",
  "إدارة المستخدمين": "Users & accounts",
  "إدارة الرصيد": "Wallet & credits",
  "إدارة الباقات والأسعار": "Pricing & plans",
  "قاطع الدائرة": "Circuit breaker",
  "الوكيل المركزي": "Central Agent",
};

function sectionForAdminPath(pathname: string, isArabic: boolean): string {
  const sections: Array<{ match: string; ar: string; en: string }> = [
    { match: "/admin/api-keys", ar: "المزودون والنماذج", en: "Providers & Models" },
    { match: "/admin/models", ar: "المزودون والنماذج", en: "Providers & Models" },
    { match: "/admin/users", ar: "المستخدمون والحسابات", en: "Users & Accounts" },
    { match: "/admin/credit-management", ar: "الأرصدة والمحفظة", en: "Credits & Wallet" },
    { match: "/admin/pricing", ar: "الأسعار والباقات", en: "Pricing & Plans" },
    { match: "/admin/circuit-breaker", ar: "النظام والأمان", en: "System & Security" },
    { match: "/admin/agents", ar: "التوجيه والوكيل المركزي", en: "Routing & Agent" },
  ];
  const current = sections.find((section) => pathname.startsWith(section.match));
  return current ? (isArabic ? current.ar : current.en) : (isArabic ? "مساحة الإدارة" : "Admin workspace");
}

function PageHeader({ title }: { title: string }) {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const pathname = usePathname();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const section = sectionForAdminPath(pathname, isArabic);
  return <View style={styles.header}>
    <View style={[styles.headerBreadcrumbs, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
      <Link href="/admin" asChild>
        <TouchableOpacity activeOpacity={0.7} accessibilityRole="link">
          <Text style={styles.back}>{isArabic ? "مركز التحكم" : "Control Center"}</Text>
        </TouchableOpacity>
      </Link>
      <Text style={styles.breadcrumbSeparator}>/</Text>
      <Text style={styles.breadcrumbSection}>{section}</Text>
    </View>
    <Text style={[styles.pageTitle, { textAlign: isArabic ? "right" : "left" }]}>{isArabic ? title : (PAGE_TITLE_EN[title] ?? title)}</Text>
  </View>;
}
function ErrorText({ children }: { children: string | null }) { const { colors } = useSulyTheme(); const styles = useMemo(() => createStyles(colors), [colors]); return children ? <Text accessibilityRole="alert" style={styles.error}>{children}</Text> : null; }
function isModelChatCapable(model: ModelRow): boolean {
  if (typeof model.capabilities_json === "string") {
    try { return JSON.parse(model.capabilities_json)?.chat !== false; } catch { return true; }
  }
  return model.capabilities_json?.chat !== false;
}
function probeErrorLabel(code: string | null) {
  if (!code) return "تعذر الحصول على رد صالح.";
  if (code === "model_not_chat_capable") return "هذا نموذج غير دردشة؛ لا يمكن اختباره عبر واجهة الدردشة النصية.";
  if (code === "provider_http_401" || code === "provider_http_403" || code === "credential_unavailable") return "تحقق من المفتاح أو صلاحياته.";
  if (code === "provider_http_429") return "تجاوز المزود حد الطلبات أو الحصة.";
  if (code === "provider_http_404") return "المزود لم يجد النموذج أو مسار الدردشة؛ قد يكون النموذج من نوع غير نصي مثل التفريغ الصوتي.";
  if (code === "provider_http_400") return "المزود رفض صيغة الطلب أو النموذج غير متوافق مع واجهة الدردشة.";
  if (code === "model_timeout") return "انتهت مهلة استجابة النموذج.";
  if (code === "empty_response") return "المزود ردّ بدون محتوى نصي قابل للقراءة.";
  if (code === "empty_response_no_choices") return "المزود أعاد استجابة بلا اختيارات أو محتوى.";
  if (code === "response_truncated") return "انتهى حد التوكنز قبل وصول نص الرد؛ أُعيد الاختبار بحد أعلى.";
  if (code === "tool_call_only") return "النموذج أعاد استدعاء أداة بدل نص؛ اختبار الدردشة النصية لم يكتمل.";
  if (code === "unexpected_response_format") return "المزود أعاد صيغة غير متوافقة مع واجهة الدردشة.";
  if (code === "provider_returned_error") return "المزود أعاد خطأ داخل الاستجابة رغم نجاح HTTP.";
  if (code === "provider_url_invalid") return "رابط المزود غير صالح.";
  if (code === "provider_disabled") return "المزود متوقف؛ فعّله قبل الاختبار.";
  return `فشل الاتصال (${code}).`;
}
function PrimaryButton({ label, onPress, disabled = false }: { label: string; onPress(): void; disabled?: boolean }) {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return <TouchableOpacity activeOpacity={0.7} accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></TouchableOpacity>;
}
function Card({ children }: { children: React.ReactNode }) { const { colors } = useSulyTheme(); const styles = useMemo(() => createStyles(colors), [colors]); return <View style={styles.card}>{children}</View>; }

export function ProvidersAdminScreen() {
  const { colors } = useSulyTheme();
  const { width } = useWindowDimensions();
  const providerTileWidth = width >= 1120 ? "24%" : width >= 760 ? "32%" : "48%";
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [archivedProviders, setArchivedProviders] = useState<ProviderRow[]>([]);
  const [showArchivedProviders, setShowArchivedProviders] = useState(false);
  const [providerModels, setProviderModels] = useState<ModelRow[]>([]);
  const [expandedProviderId, setExpandedProviderId] = useState<number | null>(null);
  const [testingProviderModelId, setTestingProviderModelId] = useState<number | null>(null);
  const [providerModelTestResults, setProviderModelTestResults] = useState<Record<number, string>>({});
  const [selectedType, setSelectedType] = useState("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selectedPreset = findPreset(selectedType);

  const load = async (showInitialLoader = false) => {
    if (showInitialLoader) setLoading(true);
    setError(null);
    try {
      const [providerRows, archivedRows, modelOverview] = await Promise.all([
        adminService.getProviders(), adminService.getArchivedProviders(), adminService.getModelsOverview(),
      ]);
      setProviders(providerRows as ProviderRow[]);
      setArchivedProviders(archivedRows as ProviderRow[]);
      setProviderModels(modelOverview.models as ModelRow[]);
    }
    catch { setError("تعذر تحميل مزودي الخدمة. تحقق من الصلاحيات وسياسات RLS."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(true); }, []);

  const syncProvider = async (provider: ProviderRow) => {
    setBusyId(provider.id); setError(null); setNotice(null);
    try {
      const result = await adminService.syncProviderModels(provider.id);
      setNotice(`مزامنة ${provider.name}: إجمالي كتالوج المزود ${result.providerTotal}، نماذج دردشة ${result.chatEligible}، نماذج أخرى ${result.nonChat}، سجلات جديدة محفوظة ${result.created}، تصحيح تصنيف النماذج القديمة ${result.capabilitiesUpdated}. ملاحظة: النماذج الجديدة تُحفظ معطّلة افتراضيًا، ولن تُحسب «جاهزة» حتى تراجعها وتفعّلها وتحدد مسارها.${result.warning ? ` تنبيه: ${result.warning}` : ""}`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت مزامنة النماذج.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleProvider = async (provider: ProviderRow) => {
    setBusyId(provider.id); setError(null); setNotice(null);
    try {
      await adminService.setProviderLifecycle(provider.id, !provider.enabled, true);
      setNotice(`${provider.name}: تم تغيير حالة المفتاح. راجع ترتيب النماذج وصحتها قبل الاعتماد عليها.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر تغيير حالة المزود."); }
    finally { setBusyId(null); }
  };

  const deleteProvider = async (provider: ProviderRow) => {
    const approved = await confirmAdminAction(
      "حذف المفتاح نهائيًا؟",
      `سيُحذف المفتاح «${provider.name}» وسجل نماذجه المرتبطة. لا يمكن التراجع عن الحذف. استخدم الإيقاف بدلًا منه إذا كنت تريد الاحتفاظ بإعداداته.`,
      "حذف نهائي",
    );
    if (!approved) return;
    setBusyId(provider.id); setError(null); setNotice(null);
    try {
      await adminService.deleteProvider(provider.id);
      setExpandedProviderId((current) => current === provider.id ? null : current);
      setNotice(`تم حذف المفتاح «${provider.name}».`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حذف المفتاح. قد تكون له سجلات مرتبطة يجب الحفاظ عليها.");
    } finally { setBusyId(null); }
  };

  const testProviderModel = async (model: ModelRow) => {
    setTestingProviderModelId(model.id);
    setProviderModelTestResults((current) => ({ ...current, [model.id]: "جارٍ الاختبار…" }));
    try {
      const result = await adminService.testModel(model.id);
      const resultLabel = result.status === "success"
        ? `نجح اختبار ${model.name} · ${Number(result.duration_ms ?? 0)}ms`
        : `فشل اختبار ${model.name}: ${probeErrorLabel(result.error_code)}`;
      setProviderModelTestResults((current) => ({ ...current, [model.id]: resultLabel }));
      // load() clears the page-level error state, so refresh first and publish
      // the result afterwards; otherwise a failed probe disappears immediately.
      await load();
      if (result.status === "success") setNotice(resultLabel);
      else setError(resultLabel);
    } catch (cause) {
      const failure = cause instanceof Error ? cause.message : "فشل الاختبار.";
      setProviderModelTestResults((current) => ({ ...current, [model.id]: failure }));
      setError(`تعذر اختبار ${model.name}: ${failure}`);
    } finally { setTestingProviderModelId(null); }
  };

  const setProviderModelRoute = async (provider: ProviderRow, model: ModelRow, route: "free_race" | "paid_fallback") => {
    if (!provider.enabled) { setError("فعّل مفتاح المزود أولًا، ثم أعد تفعيل النموذج."); return; }
    const routeLabel = route === "free_race" ? "سباق النماذج المجانية" : "البديل المدفوع";
    if (!await confirmAdminAction("تفعيل النموذج؟", `سيتم تفعيل ${model.name} ضمن مسار ${routeLabel}.`, "تفعيل النموذج")) return;
    setBusyId(provider.id); setError(null); setNotice(null);
    try {
      await adminService.updateModel(model.id, { enabled: true, routing_group: route });
      setNotice(`تم تفعيل ${model.name} ضمن ${routeLabel}.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : `تعذر تفعيل ${model.name}.`); }
    finally { setBusyId(null); }
  };

  const restoreProviderModel = async (provider: ProviderRow, model: ModelRow) => {
    if (!provider.enabled) { setError("فعّل مفتاح المزود أولًا، ثم أعد تفعيل النموذج."); return; }
    if (!await confirmAdminAction("إعادة تفعيل النموذج المقيّد؟", `سيُعاد ضبط عداد الإخفاقات وإعادة تفعيل ${model.name}.`, "مراجعة وإعادة تفعيل")) return;
    setBusyId(provider.id); setError(null); setNotice(null);
    try {
      await adminService.resetModelHealth(model.id);
      setNotice(`تمت إعادة تفعيل ${model.name}. اختبره قبل الاعتماد عليه.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : `تعذرت إعادة تفعيل ${model.name}.`); }
    finally { setBusyId(null); }
  };

  const selectPreset = (preset: ProviderPreset) => {
    const existingCount = providers.filter((provider) => provider.provider_type === preset.type).length;
    let suffix = existingCount + 1;
    let defaultName = suffix === 1 ? preset.name : `${preset.name} · مفتاح ${suffix}`;
    while (providers.some((provider) => provider.name.trim().toLocaleLowerCase() === defaultName.toLocaleLowerCase())) {
      suffix += 1;
      defaultName = `${preset.name} · مفتاح ${suffix}`;
    }
    setSelectedType(preset.type);
    setName(defaultName);
    setBaseUrl(preset.baseUrl);
    setKey("");
    setError(null);
    setNotice(null);
    setShowAdvanced(Boolean(preset.requiresBaseUrl));
  };

  const save = async () => {
    const preset = selectedPreset;
    if (!preset) { setError("اختر المزود من القائمة أولًا."); return; }
    const providerName = name.trim();
    if (!providerName) { setError("أدخل اسمًا مميزًا لهذا المفتاح، مثل «أساسي» أو «احتياطي»."); return; }
    if (providers.some((provider) => provider.name.trim().toLocaleLowerCase() === providerName.toLocaleLowerCase())) {
      setError("اسم هذا المفتاح مستخدم بالفعل. اختر اسمًا مختلفًا حتى لا تستبدل مفتاحًا محفوظًا."); return;
    }
    if (!key.trim()) { setError(`الصق مفتاح ${preset.name}. ${preset.keyHint}.`); return; }
    const url = baseUrl.trim();
    if (!url) { setError("هذا المزود يحتاج رابط HTTPS. اكتبه في الخيارات المتقدمة."); return; }
    try { if (new URL(url).protocol !== "https:") throw new Error(); }
    catch { setError("رابط المزود يجب أن يكون HTTPS صحيحًا."); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await adminService.createProvider({
        name: providerName,
        provider_type: preset.type,
        base_url: url,
        description: description.trim(),
        api_key: key.trim(),
      });
      setKey("");
      setNotice(`تم حفظ المفتاح «${providerName}». إجمالي النماذج التي أعادها المزود: ${result.providerTotal}، نماذج دردشة: ${result.chatEligible}، نماذج أخرى (صورة/صوت/فيديو وغيرها): ${result.nonChat}، سجلات جديدة محفوظة: ${result.created}، تصحيح تصنيف النماذج القديمة: ${result.capabilitiesUpdated}.${result.warning ? ` تنبيه: ${result.warning}` : ""}`);
      setName("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "فشل حفظ المزود.");
    } finally {
      setBusy(false);
    }
  };

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <PageHeader title="مزودو الخدمة" />
    <Text style={styles.explainer}>أضف أكثر من مفتاح للخدمة نفسها عند الحاجة. كل مفتاح يُحفظ كحساب مستقل، وتُربط به نماذجه وسجل صحته وحده؛ قيم المفاتيح لا تظهر بعد الحفظ.</Text>
    <Card><Text style={styles.detail}>إيقاف المفتاح يؤرشفه ويخفيه من الكتالوجات النشطة، ويوقف نماذجه ومساراته. تُحفظ إعداداته السابقة لاستعادتها عند إعادة التفعيل، بينما تظل جميع سجلات التكلفة والاستهلاك والأرصدة والمعاملات محفوظة دون تعديل.</Text></Card>
    <Card>
      <View style={styles.providerFormHeading}><View style={styles.sectionIcon}><Text style={styles.sectionIconText}>⌘</Text></View><View style={styles.providerFormHeadingText}><Text style={styles.sectionTitle}>إضافة مفتاح API</Text><Text style={styles.detail}>كل إضافة تنشئ حسابًا ومجموعة نماذج مستقلين</Text></View></View>
      <Text style={styles.sectionTitle}>١. اختر الخدمة</Text>
      <View style={styles.rowWrap}>
        {providerPresets.map((preset) => (
          <Pressable
            key={preset.type}
            onPress={() => selectPreset(preset)}
            accessibilityRole="button"
            accessibilityState={{ selected: selectedType === preset.type }}
            style={[styles.preset, selectedType === preset.type && styles.presetSelected]}
          >
            <Text style={[styles.presetText, selectedType === preset.type && styles.presetTextSelected]}>{preset.name}</Text>
          </Pressable>
        ))}
      </View>
      {selectedPreset ? (
        <Text style={styles.hint}>
          {selectedPreset.requiresBaseUrl
            ? "أدخل رابط البوابة المتوافقة مع OpenAI في الخيارات المتقدمة."
            : `الرابط المستخدم: ${selectedPreset.baseUrl}`}
        </Text>
      ) : null}

      <Text style={styles.sectionTitle}>٢. سمّ هذا المفتاح</Text>
      <Text style={styles.detail}>مثال: «أساسي»، «احتياطي»، أو «فريق ٢». يمكنك إضافة مفتاح آخر للخدمة نفسها باسم مختلف.</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} placeholder={selectedPreset ? `${selectedPreset.name} · أساسي` : "اختر الخدمة أولًا"} placeholderTextColor={colors.textMuted} maxLength={120} editable={Boolean(selectedPreset)} />

      <Text style={styles.sectionTitle}>٣. الصق مفتاح API</Text>
      <TextInput
        style={styles.input}
        value={key}
        onChangeText={setKey}
        placeholder={selectedPreset ? selectedPreset.keyHint : "اختر المزود أولًا"}
        placeholderTextColor={colors.textMuted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        editable={Boolean(selectedPreset)}
      />
      <Pressable onPress={() => setShowAdvanced((value) => !value)} accessibilityRole="button">
        <Text style={styles.link}>{showAdvanced ? "إخفاء الخيارات المتقدمة" : "خيارات متقدمة (الرابط والوصف)"}</Text>
      </Pressable>
      {showAdvanced ? <>
        <Text style={styles.label}>رابط الخدمة (HTTPS)</Text>
        <TextInput style={styles.input} value={baseUrl} onChangeText={setBaseUrl} placeholder="https://api.example.com/v1" placeholderTextColor={colors.textMuted} autoCapitalize="none" keyboardType="url" />
        <Text style={styles.label}>وصف اختياري</Text>
        <TextInput style={styles.input} value={description} onChangeText={setDescription} placeholder="ملاحظة داخلية" placeholderTextColor={colors.textMuted} />
      </> : null}
      <ErrorText>{error}</ErrorText>
      {notice && <Text style={styles.success}>{notice}</Text>}
      <PrimaryButton label={busy ? "جارٍ الحفظ ومزامنة النماذج…" : "إضافة المفتاح ومزامنة نماذجه"} onPress={() => void save()} disabled={busy || !selectedPreset || !key.trim() || !name.trim()} />
    </Card>
    <View style={styles.sectionRow}><View><Text style={styles.sectionTitle}>حسابات المفاتيح المسجلة</Text><Text style={styles.detail}>{providers.length} مفتاح · يمكن أن تتكرر النماذج بين مفاتيح مختلفة</Text></View><Pressable accessibilityRole="button" onPress={() => void load()}><Text style={styles.link}>تحديث</Text></Pressable></View>
    {loading ? <ActivityIndicator color={colors.primary} /> : providers.length === 0 ? <Text style={styles.detail}>لا يوجد مفتاح مسجل بعد. أضف مفتاحًا ليظهر حسابه ونماذجه هنا.</Text> : <View style={styles.providerGrid}>
      {providers.map((provider) => {
        const modelsForProvider = providerModels.filter((model) => model.provider_id === provider.id);
        const routableCount = modelsForProvider.filter((model) => provider.enabled && model.enabled && model.routing_group !== "disabled" && !model.health?.auto_restricted).length;
        const restrictedCount = modelsForProvider.filter((model) => model.health?.auto_restricted).length;
        return <View key={provider.id} style={[styles.providerTile, { width: providerTileWidth }]}>
          <View style={styles.providerTileTop}>
            <View style={styles.providerIcon}><Ionicons name="key-outline" size={23} color={colors.primary}/></View>
            <View style={[styles.statusBadge, provider.enabled ? styles.statusEnabled : styles.statusDisabled]}><Text style={[styles.statusBadgeText, provider.enabled ? styles.statusEnabledText : styles.statusDisabledText]}>{provider.enabled ? "مفعّل" : "متوقف"}</Text></View>
          </View>
          <View style={styles.providerTileInfo}>
            <Text numberOfLines={2} style={styles.cardTitle}>{provider.name}</Text>
            <Text numberOfLines={1} style={styles.detail}>{provider.provider_type} · مزامنة النماذج: {provider.last_test_status === "success" ? "ناجحة" : provider.last_test_status === "error" ? "فشلت" : "لم تتم"}</Text>
            <Text selectable style={styles.detail}>URL: {provider.base_url ?? "غير محدد"}</Text>
            <Text style={styles.providerStat}>{modelsForProvider.length} نموذج · {routableCount} متاح</Text>
            {restrictedCount ? <Text style={styles.providerRestrictedStat}>{restrictedCount} مقيّد صحيًا</Text> : null}
          </View>
          <View style={styles.providerTileActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="مزامنة النماذج" disabled={busyId !== null} onPress={() => void syncProvider(provider)} style={styles.providerTileAction}><Ionicons name="sync-outline" size={17} color={colors.primary}/></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="عرض نماذج المفتاح" accessibilityState={{ expanded: expandedProviderId === provider.id }} onPress={() => setExpandedProviderId((current) => current === provider.id ? null : provider.id)} style={styles.providerTileAction}><Ionicons name={expandedProviderId === provider.id ? "chevron-up" : "grid-outline"} size={17} color={colors.textSecondary}/></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={provider.enabled ? "إيقاف المزود" : "تفعيل المزود"} disabled={busyId !== null} onPress={() => void toggleProvider(provider)} style={styles.providerTileAction}><Ionicons name={provider.enabled ? "power-outline" : "play-outline"} size={17} color={provider.enabled ? colors.warning : colors.success}/></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="حذف المفتاح نهائيًا" disabled={busyId !== null} onPress={() => void deleteProvider(provider)} style={styles.providerTileAction}><Ionicons name="trash-outline" size={17} color={colors.error}/></Pressable>
          </View>
          {expandedProviderId === provider.id ? (
            <View style={styles.providerModelsList}>
              {modelsForProvider.length === 0 ? <Text style={styles.detail}>لا توجد نماذج مسجلة لهذا المفتاح.</Text> : modelsForProvider.map((model) => (
                <View key={model.id} style={styles.providerModelRow}>
                  <View style={styles.providerModelHeader}>
                    <View style={styles.providerModelInfo}>
                      <Text style={styles.providerModelName}>{model.name}</Text>
                      <Text selectable style={styles.providerModelIdentifier}>{model.model_identifier}</Text>
                    </View>
                    {(typeof model.capabilities_json === "string" ? model.capabilities_json.replace(/\s/g, "").includes('"chat":false') : model.capabilities_json?.chat === false) ? (
                      <Text style={styles.detail}>غير دردشة</Text>
                    ) : (
                      <Pressable accessibilityRole="button" accessibilityLabel={`اختبار ${model.name}`} disabled={testingProviderModelId !== null || !provider.enabled} onPress={() => void testProviderModel(model)} style={styles.providerTileAction}>
                        {testingProviderModelId === model.id ? <ActivityIndicator size="small" color={colors.primary}/> : <Ionicons name="flask-outline" size={17} color={provider.enabled ? colors.primary : colors.textMuted}/>}
                      </Pressable>
                    )}
                  </View>
                  <Text style={styles.detail}>{model.enabled ? "النموذج مفعّل" : "النموذج معطّل"} · {model.health?.auto_restricted ? "مقيّد صحيًا" : model.routing_group === "disabled" ? "غير مضاف لمسار" : model.routing_group}</Text>
                  {providerModelTestResults[model.id] ? <Text accessibilityLiveRegion="polite" style={styles.probeFeedback}>{providerModelTestResults[model.id]}</Text> : null}
                  <View style={styles.rowWrap}>
                    {!provider.enabled ? <Text style={styles.detail}>فعّل مفتاح المزود أولًا من زر الطاقة أعلى البطاقة.</Text>
                      : model.health?.auto_restricted ? <PrimaryButton label="مراجعة وإعادة تفعيل" onPress={() => void restoreProviderModel(provider, model)} disabled={busyId !== null || testingProviderModelId !== null} />
                      : !model.enabled || model.routing_group === "disabled" ? <>
                        <PrimaryButton label="فك التعطيل · سباق مجاني" onPress={() => void setProviderModelRoute(provider, model, "free_race")} disabled={busyId !== null || testingProviderModelId !== null} />
                        <PrimaryButton label="فك التعطيل · بديل مدفوع" onPress={() => void setProviderModelRoute(provider, model, "paid_fallback")} disabled={busyId !== null || testingProviderModelId !== null} />
                      </> : <PrimaryButton label="تعطيل النموذج" onPress={async () => {
                        if (!await confirmAdminAction("تعطيل النموذج؟", `سيُزال ${model.name} من التوجيه.`, "تعطيل النموذج")) return;
                        setBusyId(provider.id); setError(null);
                        try { await adminService.updateModel(model.id, { enabled: false, routing_group: "disabled" }); await load(); setNotice(`تم تعطيل ${model.name}.`); }
                        catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر تعطيل النموذج."); }
                        finally { setBusyId(null); }
                      }} disabled={busyId !== null || testingProviderModelId !== null} />}
                  </View>
                </View>
              ))}
              <Link href="/admin/models" asChild><Pressable><Text style={styles.link}>فتح كتالوج النماذج وإدارة الأولوية</Text></Pressable></Link>
            </View>
          ) : null}
        </View>;
      })}
    </View>}
    <Card>
      <View style={styles.sectionRow}>
        <View><Text style={styles.sectionTitle}>المفاتيح المؤرشفة</Text><Text style={styles.detail}>المفاتيح المتوقفة مخفية عن الكتالوجات والإحصاءات التشغيلية. افتح الأرشيف فقط عند الحاجة للاستعادة.</Text></View>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchivedProviders }} onPress={() => setShowArchivedProviders((value) => !value)}><Text style={styles.link}>{showArchivedProviders ? "إخفاء الأرشيف" : `عرض الأرشيف (${archivedProviders.length})`}</Text></Pressable>
      </View>
      {showArchivedProviders ? (
        archivedProviders.length === 0
          ? <Text style={styles.detail}>لا توجد مفاتيح مؤرشفة.</Text>
          : <View style={styles.providerGrid}>{archivedProviders.map((provider) => <View key={provider.id} style={[styles.providerTile, { width: providerTileWidth }]}>
              <View style={styles.providerTileInfo}>
                <Text style={styles.cardTitle}>{provider.name}</Text>
                <Text numberOfLines={1} style={styles.detail}>{provider.provider_type} · مؤرشف</Text>
                <Text selectable style={styles.detail}>URL: {provider.base_url ?? "غير محدد"}</Text>
                <Text style={styles.detail}>الإعدادات محفوظة.</Text>
              </View>
              <PrimaryButton
                label={busyId === provider.id ? "جارٍ الاستعادة…" : "استعادة المفتاح وإعداداته"}
                onPress={() => void (async () => {
                  setBusyId(provider.id); setError(null); setNotice(null);
                  try {
                    const result = await adminService.setProviderLifecycle(provider.id, true, true);
                    setNotice(result.restored
                      ? `تمت استعادة ${provider.name} وإعداداته السابقة. راجع صحة النماذج قبل التشغيل.`
                      : `تم تفعيل ${provider.name}. لم توجد لقطة إعدادات سابقة لاستعادتها؛ راجع التعيينات يدويًا.`);
                    await load();
                  } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذرت استعادة المفتاح."); }
                  finally { setBusyId(null); }
                })()}
                disabled={busyId !== null}
              />
              <Pressable accessibilityRole="button" disabled={busyId !== null} onPress={() => void deleteProvider(provider)} style={styles.providerExpandAction}>
                <Text style={{ color: colors.error, fontWeight: "700" }}>حذف المفتاح نهائيًا</Text>
                <Ionicons name="trash-outline" size={16} color={colors.error}/>
              </Pressable>
            </View>)}</View>
      ) : null}
    </Card>
  </ScrollView>;
}

export function ModelsAdminScreen({ showPricing = true }: { showPricing?: boolean } = {}) {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [models, setModels] = useState<ModelRow[]>([]);
  const [modelPrices, setModelPrices] = useState<Record<number, ModelPriceSummary>>({});
  const [search, setSearch] = useState(typeof q === "string" ? q : "");
  const [modelFilter, setModelFilter] = useState<"all" | "enabled" | "disabled" | "restricted">(typeof q === "string" && q.trim() ? "all" : "enabled");
  const [modelViewMode, setModelViewMode] = useState<"table" | "cards">("cards");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testingModelId, setTestingModelId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<number, string>>({});
  const [batchTesting, setBatchTesting] = useState(false);
  const [batchResults, setBatchResults] = useState<Record<number, { status: "success" | "error"; durationMs: number; errorCode: string | null }>>({});
  const [batchFilter, setBatchFilter] = useState<"all" | "success" | "error">("all");

  useEffect(() => {
    if (typeof q !== "string") return;
    setSearch(q);
    if (q.trim()) setModelFilter("all");
  }, [q]);

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    return models.filter((model) => {
      const matchesQuery = !query || `${model.name} ${model.model_identifier} ${model.provider_name} ${model.provider_type ?? ""} ${model.routing_group}`.toLowerCase().includes(query);
      const providerVisible = model.provider_enabled === true;
      const matchesFilter = providerVisible && (
        modelFilter === "all"
        || (modelFilter === "enabled" && model.enabled && model.routing_group !== "disabled" && !model.health?.auto_restricted)
        || (modelFilter === "disabled" && (!model.enabled || model.routing_group === "disabled"))
        || (modelFilter === "restricted" && Boolean(model.health?.auto_restricted))
      );
      const batchStatus = batchResults[model.id]?.status;
      const matchesBatch = batchFilter === "all" || batchStatus === batchFilter;
      return matchesQuery && matchesFilter && matchesBatch;
    });
  }, [models, modelFilter, search, batchFilter, batchResults]);

  // حالة تعديل النموذج المختار ومراجعة سجل محاولاته
  const [selectedModel, setSelectedModel] = useState<ModelRow | null>(null);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [probeLogs, setProbeLogs] = useState<ProbeLogRow[]>([]);
  const [editTiers, setEditTiers] = useState<string[]>([]);
  const [editTimeout, setEditTimeout] = useState("30000");
  const [editThreshold, setEditThreshold] = useState("3");
  const [editWindow, setEditWindow] = useState("15");
  const [editCapabilities, setEditCapabilities] = useState<ModelCapabilityState>({ chat: true, vision: false, pdf: false, word: false, video: false, gmail: false, google_drive: false, github: false });
  const [editTaskRoles, setEditTaskRoles] = useState<string[]>(["general"]);

  const load = async (showInitialLoader = false) => {
    if (showInitialLoader) setLoading(true);
    setError(null);
    try {
      const [result, priceRows] = await Promise.all([adminService.getModelsOverview(), adminService.getModelPriceVersions()]);
      setModels(result.models as ModelRow[]);
      setModelPrices(Object.fromEntries((priceRows as Array<ModelPriceSummary & { model_id: number }>).map((row) => [Number(row.model_id), row])));
    } catch { setError("تعذر تحميل النماذج أو إعدادات التوجيه."); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(true); }, []);

  const openModelDetails = async (model: ModelRow) => {
    setSelectedModel(model);
    setEditTiers(model.allowed_tiers ?? ["max"]);
    setEditTimeout(String(model.response_timeout_ms ?? 30000));
    setEditThreshold(String(model.restriction_failure_threshold ?? 3));
    setEditWindow(String(model.restriction_window_minutes ?? 15));
    setEditCapabilities(parseModelCapabilityState(model.capabilities_json));
    setEditTaskRoles(model.task_roles?.length ? model.task_roles : ["general"]);
    try {
      const [logs, probes] = await Promise.all([adminService.getModelAttempts(model.id), adminService.getModelProbeLogs(model.id)]);
      setAttempts(logs as AttemptRow[]);
      setProbeLogs(probes as ProbeLogRow[]);
    } catch {
      setAttempts([]);
      setProbeLogs([]);
    }
  };

  const saveModelDetail = async () => {
    if (!selectedModel) return;
    const timeout = Number(editTimeout), threshold = Number(editThreshold), window = Number(editWindow);
    if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 120000 || !Number.isInteger(threshold) || threshold < 1 || !Number.isInteger(window) || window < 1) {
      setError("المهلة 1000-120000، العتبة والنطاق أعداد صحيحة موجبة.");
      return;
    }
    setBusy(true); setError(null);
    try {
      await adminService.updateModel(selectedModel.id, {
        allowed_tiers: editTiers,
        capabilities_json: JSON.stringify(editCapabilities),
        task_roles: editTaskRoles,
        response_timeout_ms: timeout,
        restriction_failure_threshold: threshold,
        restriction_window_minutes: window,
      });
      setSelectedModel(null);
      await load();
    } catch {
      setError("تعذر تحديث إعدادات النموذج الفردية.");
    } finally {
      setBusy(false);
    }
  };

  const toggleTier = (tier: string) => {
    setEditTiers((prev) => prev.includes(tier) ? prev.filter((t) => t !== tier) : [...prev, tier]);
  };
  const toggleTaskRole = (role: string) => {
    setEditTaskRoles((prev) => prev.includes(role)
      ? prev.filter((item) => item !== role)
      : [...prev.filter((item) => item !== "general" && role !== "general"), role]);
  };

  const disable = async (model: ModelRow) => {
    if (!await confirmAdminAction("تعطيل النموذج؟", `سيُزال ${model.name} من التوجيه.`, "تعطيل النموذج")) return;
    setBusy(true);
    try { await adminService.updateModel(model.id, { enabled: false, routing_group: "disabled" }); await load(); }
    catch { setError("تعذر تعطيل النموذج."); }
    finally { setBusy(false); }
  };

  const assignRoute = async (model: ModelRow, route: "free_race" | "paid_fallback") => {
    if (!await confirmAdminAction("تفعيل النموذج؟", `سيُفعّل ${model.name} ضمن مسار ${route}.`, "تفعيل")) return;
    setBusy(true);
    try { await adminService.updateModel(model.id, { enabled: true, routing_group: route }); await load(); }
    catch { setError("تعذر تحديث مسار النموذج."); }
    finally { setBusy(false); }
  };

  const resetHealth = async (model: ModelRow) => {
    if (!await confirmAdminAction("إعادة ضبط صحة النموذج؟", `سيُصفّر هذا الإجراء عداد الإخفاق ويعيد تفعيل ${model.name} في قاعدة البيانات.`, "إعادة الضبط")) return;
    setBusy(true);
    try { await adminService.resetModelHealth(model.id); await load(); }
    catch { setError("تعذر إعادة ضبط سجل صحة النموذج."); }
    finally { setBusy(false); }
  };

  const testModel = async (model: ModelRow) => {
    setTestingModelId(model.id); setError(null);
    try {
      const result = await adminService.testModel(model.id);
      setTestResults((current) => ({
        ...current,
        [model.id]: result.status === "success" ? `نجح الطلب · ${result.duration_ms}ms` : `فشل الطلب · ${probeErrorLabel(result.error_code)}`,
      }));
      await load();
    } catch (cause) {
      setTestResults((current) => ({ ...current, [model.id]: `فشل الطلب · ${cause instanceof Error ? cause.message : "تعذر تشغيل الاختبار."}` }));
    } finally { setTestingModelId(null); }
  };

  const testFilteredModels = async () => {
    if (!filteredModels.length) return;
    setBatchTesting(true); setError(null); setBatchResults({}); setBatchFilter("all");
    try {
      await adminService.testModelsBatch(filteredModels.map((model) => model.id), (result) => {
        setBatchResults((current) => ({ ...current, [result.modelId]: result }));
        setTestResults((current) => ({ ...current, [result.modelId]: result.status === "success" ? `نجح الطلب · ${result.durationMs}ms · أُضيف للتشغيل` : `فشل الطلب · ${probeErrorLabel(result.errorCode)}` }));
      });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر إكمال الاختبار الشامل."); }
    finally { setBatchTesting(false); }
  };

  return <>
    <View style={styles.screen}>
      <FlatList
        style={styles.screen}
        contentContainerStyle={styles.content}
        data={loading ? [] : filteredModels}
        keyExtractor={(model) => String(model.id)}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View style={styles.modelListHeader}>
          <PageHeader title="كتالوج النماذج النصية" />
          <Link href="/admin/api-keys" asChild><Pressable accessibilityRole="button"><Text style={styles.link}>إدارة المزودين ومفاتيح API</Text></Pressable></Link>
          <ErrorText>{error}</ErrorText>
          {!loading ? <>
            <Link href="/admin/models" asChild><Pressable accessibilityRole="button"><Text style={styles.link}>مراجعة واعتماد القدرات من مركز النماذج الموحد</Text></Pressable></Link>
            <View style={styles.modelsSectionHeader}><View style={styles.modelsHeadingCopy}><Text style={styles.sectionTitle}>كتالوج النماذج</Text><Text style={styles.detail}>إدارة الحالة ومسار التوجيه والقيود وسجل الصحة</Text></View><View style={styles.totalBadge}><Text style={styles.totalBadgeText}>{models.length} نموذج</Text></View></View>
            <View style={styles.searchWrap}><Text style={styles.searchGlyph}>⌕</Text><TextInput style={[styles.input, styles.modelSearchInput]} value={search} onChangeText={setSearch} placeholder="ابحث بالاسم أو المزود أو المسار" placeholderTextColor={colors.textMuted} autoCapitalize="none" /><Pressable accessibilityRole="button" onPress={() => setSearch("")}><Text style={styles.link}>مسح</Text></Pressable></View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {([
                ["all", `الكل · ${models.filter((model) => model.provider_enabled === true).length}`],
                ["enabled", `جاهزة · ${models.filter((model) => model.provider_enabled === true && model.enabled && model.routing_group !== "disabled" && !model.health?.auto_restricted).length}`],
                ["disabled", `معطّلة · ${models.filter((model) => model.provider_enabled === true && (!model.enabled || model.routing_group === "disabled")).length}`],
                ["restricted", `مقيّدة · ${models.filter((model) => model.provider_enabled === true && model.health?.auto_restricted).length}`],
              ] as const).map(([filter, label]) => <Pressable key={filter} accessibilityRole="button" accessibilityState={{ selected: modelFilter === filter }} onPress={() => setModelFilter(filter)} style={[styles.filterChip, modelFilter === filter && styles.filterChipSelected]}><Text style={[styles.filterText, modelFilter === filter && styles.filterTextSelected]}>{label}</Text></Pressable>)}
            </ScrollView>
            <Text style={styles.resultsCount}>عرض {filteredModels.length} من {models.length}</Text>

            <Card><View style={styles.sectionRow}><View style={styles.batchCopy}><Text style={styles.sectionTitle}>اختبار شامل للنماذج</Text><Text style={styles.detail}>يختبر النماذج الظاهرة بالتوازي حتى 5 نماذج، باستخدام طلب قصير قليل التوكنز.</Text></View><PrimaryButton label={batchTesting ? "جارٍ الاختبار…" : `اختبار ${filteredModels.length} نموذج`} onPress={() => void testFilteredModels()} disabled={batchTesting || testingModelId !== null || filteredModels.length === 0} /></View>{Object.keys(batchResults).length > 0 ? <View style={styles.batchSummary}><Pressable onPress={() => setBatchFilter("success")}><Text style={styles.success}>الناجح: {Object.values(batchResults).filter((result) => result.status === "success").length}</Text></Pressable><Pressable onPress={() => setBatchFilter("error")}><Text style={styles.warning}>الفاشل: {Object.values(batchResults).filter((result) => result.status === "error").length}</Text></Pressable><Pressable onPress={() => setBatchFilter("all")}><Text style={styles.detail}>الكل</Text></Pressable><Text style={styles.detail}>تم اختبار: {Object.keys(batchResults).length}</Text></View> : null}</Card>

            <Card><View style={styles.healthProbeHeading}><View style={styles.sectionIcon}><Text style={styles.sectionIconText}>ϟ</Text></View><View style={styles.settingsHeadingText}><Text style={styles.sectionTitle}>مراقبة صحة النماذج</Text><Text style={styles.detail}>فحص تلقائي يوميًا الساعة 02:00 UTC لكل نموذج مفعّل ولكل مفتاح مرتبط به. يستخدم طلبًا قصيرًا بحد أقصى 16 token، ولا يخصم رصيد المستخدم؛ قد يستهلك استخدامًا لدى مزود الخدمة.</Text></View></View><Text style={styles.detail}>بعد 3 إخفاقات فحص متتالية يُستبعد النموذج آليًا من التوجيه، ويعود بعد نجاح فحصين متتاليين. الإيقاف اليدوي لا يُلغى بالفحص.</Text></Card>
            
          </> : null}
        </View>}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} style={styles.listLoading} /> : <Card><Text style={styles.emptyIcon}>⌕</Text><Text style={styles.detail}>لا توجد نماذج تطابق البحث أو عامل التصفية المحدد.</Text></Card>}
        ListFooterComponent={showPricing ? <View style={{ paddingTop: 14 }}><ModelPricingAdminCard /></View> : undefined}
        renderItem={({ item: model }) => {
          const providerIsOff = model.provider_enabled === false;
          const isManuallyOff = !model.enabled || model.routing_group === "disabled";
          const status = model.health?.auto_restricted ? "مقيّد آليًا" : providerIsOff ? "المفتاح متوقف" : isManuallyOff ? "معطّل يدويًا" : "جاهز للتوجيه";
          const statusTextStyle = model.health?.auto_restricted ? styles.statusRestrictedText : providerIsOff || isManuallyOff ? styles.statusDisabledText : styles.statusEnabledText;
          const attempts = Number(model.health?.total_attempts ?? 0);
          const successRate = attempts ? `${Math.round(Number(model.health?.successful_attempts ?? 0) / attempts * 100)}%` : "—";
          return modelViewMode === "table" ? <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled style={styles.modelTableScroller}><View style={styles.modelTableRow}>
            <View style={styles.modelsTableName}><Text style={styles.cardTitle} numberOfLines={1}>{model.name}</Text><Text style={styles.modelTableSub} numberOfLines={1}>المزود: {model.provider_type ?? "—"} · اسم المفتاح: {model.provider_name}</Text><Text style={styles.modelTableSub} numberOfLines={1}>{model.model_identifier}</Text><Text style={styles.modelTableSub}>مسار: {model.routing_group} · أولوية {model.priority}</Text></View>
            <View style={styles.modelsTableCapabilities}>{MODEL_CAPABILITY_OPTIONS.filter(([key]) => parseModelCapabilityState(model.capabilities_json)[key]).map(([key, label]) => <Pressable key={key} onPress={() => void openModelDetails(model)} accessibilityRole="button" accessibilityLabel={`قدرة ${label} · فتح تفاصيل النموذج`} style={styles.capabilityIconButton}><Ionicons name={MODEL_CAPABILITY_ICONS[key]} size={16} color={colors.textSecondary} /></Pressable>)}</View>
            <View style={styles.modelsTablePrice}><Text style={styles.modelMetricValue}>{formatModelPrice(modelPrices[model.id]?.provider_input_cost_egp_per_million, modelPrices[model.id]?.currency)}</Text><Text style={styles.modelTableSub}>بيع: {formatModelPrice(modelPrices[model.id]?.selling_input_egp_per_million, modelPrices[model.id]?.currency)}</Text></View>
            <View style={styles.modelsTablePrice}><Text style={styles.modelMetricValue}>{formatModelPrice(modelPrices[model.id]?.provider_output_cost_egp_per_million, modelPrices[model.id]?.currency)}</Text><Text style={styles.modelTableSub}>بيع: {formatModelPrice(modelPrices[model.id]?.selling_output_egp_per_million, modelPrices[model.id]?.currency)}</Text></View>
            <View style={styles.modelsTableMetric}><Text style={[styles.statusBadgeText, statusTextStyle]}>{status}</Text></View>
            <View style={styles.modelsTableMetric}><Text style={styles.modelMetricValue}>{model.health?.average_latency_ms == null ? "—" : `${Math.round(model.health.average_latency_ms)}ms`}</Text></View>
            <View style={styles.modelsTableActions}>
              <Pressable accessibilityRole="button" onPress={() => void openModelDetails(model)} style={styles.detailsAction}><Text style={styles.link}>⚙  القيود وسجل الفحوص</Text></Pressable>
              {isModelChatCapable(model) ? <PrimaryButton label={testingModelId === model.id ? "جارٍ الفحص…" : "اختبار فوري"} onPress={() => void testModel(model)} disabled={busy || testingModelId !== null} /> : <Text style={styles.detail}>غير دردشة · لا يدعم اختبار الدردشة</Text>}
              {testResults[model.id] ? <Text accessibilityRole="text" style={testResults[model.id].startsWith("نجح الطلب") ? styles.success : styles.warning}>{testResults[model.id]}</Text> : null}
              {model.health?.auto_restricted ? <PrimaryButton label="مراجعة وإعادة تفعيل" onPress={() => void resetHealth(model)} disabled={busy || testingModelId !== null} /> : providerIsOff ? <Link href="/admin/api-keys" asChild><Pressable style={styles.detailsAction}><Text style={styles.link}>اذهب لتفعيل المفتاح</Text></Pressable></Link> : isManuallyOff ? <><PrimaryButton label="تفعيل ضمن سباق مجاني" onPress={() => void assignRoute(model, "free_race")} disabled={busy || testingModelId !== null} /><PrimaryButton label="تفعيل كبديل مدفوع" onPress={() => void assignRoute(model, "paid_fallback")} disabled={busy || testingModelId !== null} /></> : <PrimaryButton label="تعطيل" onPress={() => void disable(model)} disabled={busy || testingModelId !== null} />}
            </View>
          </View></ScrollView> : <Card>
            <View style={styles.providerCardHeader}>
              <View style={styles.providerHeaderText}>
                <Text style={styles.cardTitle}>{model.name}</Text>
                <Text style={styles.detail}>{model.provider_type ?? "—"} · حساب المفتاح: {model.provider_name}</Text>
                <Text style={styles.modelTableSub}>{model.model_identifier}</Text>
                <Text style={styles.modelTableSub}>المسار: {model.routing_group} · الأولوية: {model.priority}</Text>
              </View>
              <Text style={[styles.statusBadgeText, statusTextStyle]}>{status}</Text>
            </View>
            <Text style={styles.sectionTitle}>القدرات</Text>
            <View style={styles.rowWrap}>
              {MODEL_CAPABILITY_OPTIONS.filter(([key]) => parseModelCapabilityState(model.capabilities_json)[key]).map(([key, label]) => <View key={key} style={styles.pill}><Text style={styles.pillText}>{label}</Text></View>)}
              {MODEL_CAPABILITY_OPTIONS.every(([key]) => !parseModelCapabilityState(model.capabilities_json)[key]) ? <Text style={styles.detail}>لا توجد قدرات موثقة</Text> : null}
            </View>
            <View style={styles.rowWrap}>
              <View style={styles.card}><Text style={styles.detail}>تكلفة الإدخال / مليون</Text><Text style={styles.modelMetricValue}>{formatModelPrice(modelPrices[model.id]?.provider_input_cost_egp_per_million, modelPrices[model.id]?.currency)}</Text><Text style={styles.detail}>سعر البيع: {formatModelPrice(modelPrices[model.id]?.selling_input_egp_per_million, modelPrices[model.id]?.currency)}</Text></View>
              <View style={styles.card}><Text style={styles.detail}>تكلفة الإخراج / مليون</Text><Text style={styles.modelMetricValue}>{formatModelPrice(modelPrices[model.id]?.provider_output_cost_egp_per_million, modelPrices[model.id]?.currency)}</Text><Text style={styles.detail}>سعر البيع: {formatModelPrice(modelPrices[model.id]?.selling_output_egp_per_million, modelPrices[model.id]?.currency)}</Text></View>
            </View>
            <Text style={styles.detail}>متوسط الاستجابة: {model.health?.average_latency_ms == null ? "—" : Math.round(model.health.average_latency_ms) + "ms"} · نسبة النجاح: {successRate}</Text>
            <Pressable accessibilityRole="button" onPress={() => void openModelDetails(model)} style={styles.detailsAction}><Text style={styles.link}>القيود وسجل الفحوص</Text></Pressable>
            <PrimaryButton label={testingModelId === model.id ? "جارٍ الفحص…" : "اختبار فوري"} onPress={() => void testModel(model)} disabled={busy || testingModelId !== null} />
            {testResults[model.id] ? <Text style={testResults[model.id].startsWith("نجح الطلب") ? styles.success : styles.warning}>{testResults[model.id]}</Text> : null}
            {model.health?.auto_restricted ? <PrimaryButton label="مراجعة وإعادة تفعيل" onPress={() => void resetHealth(model)} disabled={busy || testingModelId !== null} /> : isManuallyOff ? <><PrimaryButton label="تفعيل ضمن سباق مجاني" onPress={() => void assignRoute(model, "free_race")} disabled={busy || testingModelId !== null} /><PrimaryButton label="تفعيل كبديل مدفوع" onPress={() => void assignRoute(model, "paid_fallback")} disabled={busy || testingModelId !== null} /></> : <PrimaryButton label="تعطيل" onPress={() => void disable(model)} disabled={busy || testingModelId !== null} />}
          </Card>;
        }}
      />
    </View>
    {/* Modal لتعديل النموذج الفردي واستعراض سجل محاولاته */}

    <Modal visible={!!selectedModel} transparent animationType="fade" onRequestClose={() => setSelectedModel(null)}>
      <View style={styles.modalBackdrop}>
        <ScrollView style={styles.modalScrollContent} contentContainerStyle={styles.modalCard}>
          <View style={styles.modalHeading}><View style={styles.sectionIcon}><Text style={styles.sectionIconText}>◈</Text></View><View style={styles.modalHeadingText}><Text style={styles.sectionTitle}>إعدادات النموذج</Text><Text style={styles.detail}>{selectedModel?.name}</Text></View></View>
          <Text style={styles.detail}>الشرائح المسموحة allowed_tiers:</Text>
          <View style={styles.rowWrap}>
            {["free", "lite", "pro", "max", "ultra_team"].map((tier) => (
              <Pressable key={tier} onPress={() => toggleTier(tier)} style={[styles.pill, editTiers.includes(tier) && styles.pillSelected]}>
                <Text style={styles.pillText}>{tier}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.detail}>قدرات هذا النموذج (لا تحدد إلا ما يدعمه المزود فعليًا):</Text>
          <View style={styles.rowWrap}>
            {MODEL_CAPABILITY_OPTIONS.map(([key, label]) => (
              <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: editCapabilities[key] }} onPress={() => setEditCapabilities((current) => ({ ...current, [key]: !current[key] }))} style={[styles.pill, editCapabilities[key] && styles.pillSelected]}>
                <Text style={styles.pillText}>{editCapabilities[key] ? "✓ " : ""}{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.detail}>تُستخدم القدرات في التوجيه التلقائي. يُرسل PDF وDOCX بعد استخراج النص، ويحتاج الفيديو إلى دعم video_url لدى المزود.</Text>
          <Text style={styles.detail}>الأقسام المسموح لهذا النموذج بالعمل فيها:</Text>
          <View style={styles.rowWrap}>
            {MODEL_TASK_ROLE_OPTIONS.map(([role, label]) => (
              <Pressable key={role} accessibilityRole="button" accessibilityState={{ selected: editTaskRoles.includes(role) }} onPress={() => toggleTaskRole(role)} style={[styles.pill, editTaskRoles.includes(role) && styles.pillSelected]}>
                <Text style={styles.pillText}>{editTaskRoles.includes(role) ? "✓ " : ""}{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.detail}>«عام» يمنح جميع أدوار الوكيل؛ وإلا يُسمح فقط بالأدوار المحددة. يجب اختيار دور واحد على الأقل.</Text>
          <NumberField label="مهلة الاستجابة response_timeout_ms" value={editTimeout} onChange={setEditTimeout} />
          <NumberField label="عتبة الإخفاق للتقييد failure_threshold" value={editThreshold} onChange={setEditThreshold} />
          <NumberField label="نافذة الحظر بالدقائق window_minutes" value={editWindow} onChange={setEditWindow} />
          <PrimaryButton label="حفظ إعدادات النموذج" onPress={() => void saveModelDetail()} disabled={busy || editTaskRoles.length === 0} />

          <View style={styles.attemptsHeading}><Text style={styles.sectionTitle}>سجل المحاولات الحديثة</Text><View style={styles.totalBadge}><Text style={styles.totalBadgeText}>{attempts.length}</Text></View></View>
          {attempts.length === 0 ? <Text style={styles.detail}>لا توجد محاولات حديثة مسجلة لهذا النموذج.</Text> : attempts.map((log, index) => (
            <View key={index} style={styles.attemptRow}>
              <View style={styles.attemptMeta}><Text style={[styles.attemptStatus, log.attempt_status.toLowerCase().includes("success") ? styles.statusEnabledText : styles.statusDisabledText]}>{log.attempt_status}</Text><Text style={styles.detail}>{log.duration_ms ?? "—"}ms</Text></View><Text style={styles.detail}>{log.created_at}</Text>
              {log.error_reason && <Text style={styles.warning}>{log.error_code ?? "خطأ"}: {log.error_reason}</Text>}
            </View>
          ))}

          <View style={styles.attemptsHeading}><Text style={styles.sectionTitle}>سجل فحوص النموذج والمفتاح</Text><View style={styles.totalBadge}><Text style={styles.totalBadgeText}>{probeLogs.length}</Text></View></View>
          {probeLogs.length === 0 ? <Text style={styles.detail}>لا يوجد فحص دوري أو يدوي مسجل بعد.</Text> : probeLogs.map((log, index) => (
            <View key={`${log.checked_at}-${index}`} style={styles.attemptRow}>
              <View style={styles.attemptMeta}><Text style={[styles.attemptStatus, log.status === "success" ? styles.statusEnabledText : log.status === "error" ? styles.warning : styles.statusDisabledText]}>{log.status === "success" ? "ناجح" : log.status === "error" ? "فاشل" : "تخطّي"} · {log.run_type === "scheduled" ? "دوري" : "يدوي"}</Text><Text style={styles.detail}>{log.duration_ms}ms</Text></View>
              <Text style={styles.detail}>{new Date(log.checked_at).toLocaleString("ar-EG")}</Text>
              {log.error_code ? <Text style={styles.warning}>{probeErrorLabel(log.error_code)}</Text> : null}
            </View>
          ))}

          <Pressable onPress={() => setSelectedModel(null)} style={styles.modalClose}><Text style={styles.link}>إغلاق</Text></Pressable>
        </ScrollView>
      </View>
    </Modal>
  </>;
}

export function UsersAdminScreen() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<UserRow | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [transactions, setTransactions] = useState<Record<string, TransactionRow[]>>({});
  const filtered = useMemo(() => { const query = search.trim().toLowerCase(); return query ? users.filter((user) => `${user.email} ${user.full_name ?? ""} ${user.id}`.toLowerCase().includes(query)) : users; }, [users, search]);
  const load = async () => { setLoading(true); setError(null); try { setUsers((await adminService.getUsers()) as UserRow[]); } catch { setError("تعذر تحميل المستخدمين. تحقق من الصلاحية وRLS."); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, []);
  const toggleBan = async (user: UserRow) => {
    const next = !user.is_banned;
    if (!await confirmAdminAction(next ? "حظر المستخدم؟" : "إلغاء الحظر؟", `${user.email} ${next ? "لن يستطيع استخدام الخدمة." : "سيتمكن من استخدام الخدمة مجددًا."}`, "تأكيد")) return;
    try { await adminService.setUserBanned(user.id, next); await load(); }
    catch { setError("تعذر تعديل حالة الحظر. قد يمنع backend حظر حساب مشرف."); }
  };
  const showTransactions = async (user: UserRow) => {
    try { const rows = await adminService.getUserTransactions(user.id) as TransactionRow[]; setTransactions((current) => ({ ...current, [user.id]: rows })); }
    catch { setError("تعذر تحميل سجل معاملات المستخدم."); }
  };
  const applyAdjustment = async () => {
    if (!selected) return;
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value === 0 || !reason.trim()) { setError("أدخل مبلغًا صحيحًا غير صفري وسببًا إلزاميًا."); return; }
    if (!await confirmAdminAction("تأكيد تعديل الرصيد؟", `سيُسجل تعديل ${value} رصيد للمستخدم ${selected.email}. السبب: ${reason.trim()}`, "تنفيذ التعديل")) return;
    try {
      const result = await adminService.adjustCredits(selected.id, value, reason.trim());
      if (result.success !== true) { setError(result.error === "insufficient_credits" ? "الرصيد المتاح لا يكفي لهذا الخصم." : "رفضت قاعدة البيانات تعديل الرصيد."); return; }
      setSelected(null); setAmount(""); setReason(""); await load();
    } catch { setError("فشل تعديل الرصيد. لم تُنفذ كتابة مباشرة على جدول الحسابات."); }
  };
  return <View style={styles.screen}>
    <PageHeader title="إدارة المستخدمين" />
    <View style={styles.searchWrap}><TextInput style={styles.input} value={search} onChangeText={setSearch} placeholder="ابحث بالاسم أو البريد أو UUID" placeholderTextColor={colors.textMuted} autoCapitalize="none" /><Pressable onPress={() => void load()}><Text style={styles.link}>تحديث</Text></Pressable></View>
    <ErrorText>{error}</ErrorText>
    {loading ? <ActivityIndicator color={colors.primary} /> : <FlatList data={filtered} keyExtractor={(item) => item.id} contentContainerStyle={styles.content} renderItem={({ item }) => <Card>
      <Text style={styles.cardTitle}>{item.full_name || item.email || item.id}</Text><Text style={styles.detail}>{item.email} · {item.subscription_tier ?? "free"}</Text><Text style={styles.detail}>الرصيد {item.balance} · {item.is_banned ? "محظور" : "نشط"}</Text><Text selectable style={styles.idText}>{item.id}</Text>
      <View style={styles.rowWrap}><Pressable onPress={() => void toggleBan(item)}><Text style={item.is_banned ? styles.success : styles.warning}>{item.is_banned ? "إلغاء الحظر" : "حظر"}</Text></Pressable><Pressable onPress={() => { setSelected(item); setAmount(""); setReason(""); }}><Text style={styles.link}>تعديل الرصيد</Text></Pressable><Pressable onPress={() => void showTransactions(item)}><Text style={styles.link}>سجل المعاملات</Text></Pressable></View>
      {transactions[item.id]?.map((tx, index) => <Text key={`${tx.id ?? tx.created_at}-${index}`} style={styles.detail}>{tx.event_type} · {tx.amount} · الرصيد {tx.balance_after} · {tx.created_at}</Text>)}
    </Card>} />}
    <Modal visible={!!selected} transparent animationType="fade" onRequestClose={() => setSelected(null)}><View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.sectionTitle}>تعديل رصيد {selected?.email}</Text><TextInput style={styles.input} value={amount} onChangeText={setAmount} keyboardType="numeric" placeholder="المبلغ (+ إضافة، - خصم)" placeholderTextColor={colors.textMuted} /><TextInput style={styles.input} value={reason} onChangeText={setReason} maxLength={500} placeholder="السبب الإلزامي" placeholderTextColor={colors.textMuted} /><PrimaryButton label="مراجعة وتنفيذ" onPress={() => void applyAdjustment()} /><Pressable onPress={() => setSelected(null)} style={styles.modalClose}><Text style={styles.link}>إلغاء</Text></Pressable></View></View></Modal>
  </View>;
}

export function CreditManagementAdminScreen() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [pricing, setPricing] = useState<Record<string, unknown> | null>(null);
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [minimum, setMinimum] = useState("10");
  const [inputRate, setInputRate] = useState("0");
  const [outputRate, setOutputRate] = useState("0");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => { setLoading(true); setError(null); try { const data = await adminService.getCreditOverview(); setPricing(data.pricing as Record<string, unknown> | null); setTransactions(data.transactions as TransactionRow[]); if (data.pricing) { setEnabled(data.pricing.enabled === true); setMinimum(String(data.pricing.minimum_request_credits ?? 10)); setInputRate(String(data.pricing.input_credits_per_1k_tokens ?? 0)); setOutputRate(String(data.pricing.output_credits_per_1k_tokens ?? 0)); } } catch { setError("تعذر تحميل تسعير الرصيد والمعاملات."); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, []);
  const save = async () => { const min = Number(minimum), input = Number(inputRate), output = Number(outputRate); if (![min, input, output].every((number) => Number.isSafeInteger(number) && number >= 0 && number <= 1_000_000_000)) { setError("أدخل أعدادًا صحيحة بين صفر ومليار."); return; } setBusy(true); setError(null); try { const result = await adminService.updateCreditPricing({ enabled, minimum: min, inputRate: input, outputRate: output }); if (result.success !== true) throw new Error(); await load(); } catch { setError("تعذر حفظ الأسعار عبر RPC الإدارية."); } finally { setBusy(false); } };
  const settlements = transactions.filter((row) => row.event_type === "settle");
  const billed = settlements.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const tokens = settlements.reduce((sum, row) => sum + Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0), 0);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}><PageHeader title="إدارة الرصيد" /><ErrorText>{error}</ErrorText>{loading ? <ActivityIndicator color={colors.primary} /> : <>
    {!pricing && <Text style={styles.warning}>لم يعثر التطبيق على إعداد التسعير. لن يُنشئ إعدادًا مفترضًا.</Text>}
    <Card><Text style={styles.sectionTitle}>تسعير الرصيد</Text><Text style={styles.detail}>الأسعار تخص الطلبات الجديدة ويُطبقها ai-router. مجموع المؤشرات أدناه مبني على آخر 100 معاملة فقط.</Text><Toggle label="تفعيل الخصم" value={enabled} onChange={setEnabled} /><NumberField label="الحد الأدنى لكل طلب" value={minimum} onChange={setMinimum} /><NumberField label="رصيد لكل 1,000 token إدخال" value={inputRate} onChange={setInputRate} /><NumberField label="رصيد لكل 1,000 token إخراج" value={outputRate} onChange={setOutputRate} /><PrimaryButton label={busy ? "جارٍ الحفظ…" : "حفظ عبر RPC"} onPress={() => void save()} disabled={busy || !pricing} /></Card>
    <Card><Text style={styles.sectionTitle}>آخر 100 معاملة</Text><Text style={styles.detail}>تسويات: {settlements.length} · الرصيد المحصل: {billed} · tokens المسجلة: {tokens} · حجوزات: {transactions.filter((row) => row.event_type === "reserve").length}</Text></Card>
    {transactions.map((row, index) => <Card key={`${row.id ?? row.created_at}-${index}`}><Text style={styles.cardTitle}>{row.event_type} · {row.amount}</Text><Text style={styles.detail}>رصيد ما بعد العملية: {row.balance_after} · source: {row.source ?? "—"}</Text><Text style={styles.detail}>المستخدم: {row.user_id ?? "—"} · {row.created_at}</Text>{row.reason && <Text style={styles.detail}>السبب: {row.reason}</Text>}</Card>)}
  </>}</ScrollView>;
}

export function PricingAdminScreen() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [plans, setPlans] = useState<PricingPlan[]>([]);
  const [features, setFeatures] = useState<PricingFeature[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { price: string; max_requests: string; monthly_credits: string; daily_credits: string }>>({});
  const [featureDrafts, setFeatureDrafts] = useState<Record<string, { title: string; value: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = async () => {
    setLoading(true); setError(null);
    try {
      const [loadedPlans, loadedFeatures] = await Promise.all([adminService.getPricingPlans(), adminService.getPricingFeatures()]);
      setPlans(loadedPlans);
      setFeatures(loadedFeatures);
      setFeatureDrafts(Object.fromEntries(loadedFeatures.map((feature) => [feature.id, { title: feature.title, value: feature.value }])));
      setDrafts(Object.fromEntries(loadedPlans.map((plan) => [plan.id, { price: String(plan.price), max_requests: String(plan.max_requests), monthly_credits: String(plan.monthly_credits), daily_credits: String(plan.daily_credits) }])));
    } catch { setError("تعذر تحميل الباقات. تحقق من migration والصلاحية."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const updateDraft = (planId: number, key: "price" | "max_requests" | "monthly_credits" | "daily_credits", value: string) => {
    const draftKey = String(planId);
    setDrafts((current) => ({ ...current, [draftKey]: { ...current[draftKey], [key]: value } }));
  };
  const save = async () => {
    const values = plans.map((plan) => {
      const draft = drafts[plan.id];
      return { plan, price: Number(draft?.price), max_requests: Number(draft?.max_requests), monthly_credits: Number(draft?.monthly_credits), daily_credits: Number(draft?.daily_credits) };
    });
    if (values.some(({ price, max_requests, monthly_credits, daily_credits }) => !Number.isFinite(price) || price < 0 || !Number.isInteger(max_requests) || max_requests < 0 || !Number.isInteger(monthly_credits) || monthly_credits < 0 || !Number.isInteger(daily_credits) || daily_credits < 0)) {
      setError("كل الأسعار والحدود يجب أن تكون أرقامًا غير سالبة، والحدود أعدادًا صحيحة."); return;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      await Promise.all(values.map(({ plan, price, max_requests, monthly_credits, daily_credits }) => adminService.updatePricingPlan(plan.id, { price, max_requests, monthly_credits, daily_credits })));
      await Promise.all(features.map((feature) => {
        const draft = featureDrafts[feature.id];
        return adminService.updatePricingFeature(feature.id, { title: draft?.title ?? feature.title, value: draft?.value ?? feature.value });
      }));
      setNotice("تم حفظ الباقات ومزاياها بنجاح.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر حفظ إعدادات الباقات."); }
    finally { setBusy(false); }
  };
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <PageHeader title="إدارة الباقات والأسعار" />
    <Text style={styles.explainer}>تُحفظ التعديلات مباشرة في Supabase، وتظل الكتابة محمية بـ suly_is_admin وسياسات RLS.</Text>
    <ErrorText>{error}</ErrorText>
    {notice && <Text style={styles.success}>{notice}</Text>}
    {loading ? <ActivityIndicator color={colors.primary} /> : <>
      {plans.map((plan) => {
        const draft = drafts[plan.id];
        return <Card key={plan.id}>
          <Text style={styles.cardTitle}>{plan.name} ({plan.id})</Text>
          <NumberField label="السعر" value={draft?.price ?? ""} onChange={(value) => updateDraft(plan.id, "price", value)} />
          <NumberField label="الحد الأقصى للطلبات" value={draft?.max_requests ?? ""} onChange={(value) => updateDraft(plan.id, "max_requests", value)} />
          <NumberField label="رصيد الاشتراك الشهري" value={draft?.monthly_credits ?? ""} onChange={(value) => updateDraft(plan.id, "monthly_credits", value)} />
          <NumberField label="حد الاستخدام اليومي (اختياري)" value={draft?.daily_credits ?? ""} onChange={(value) => updateDraft(plan.id, "daily_credits", value)} />
          <Text style={styles.label}>مزايا الباقة</Text>
          {features.filter((feature) => feature.plan_id === plan.id).map((feature) => <View key={feature.id} style={styles.featureEditor}>
            <TextInput style={styles.input} value={featureDrafts[feature.id]?.title ?? feature.title} onChangeText={(value) => setFeatureDrafts((current) => ({ ...current, [feature.id]: { ...(current[feature.id] ?? { value: feature.value }), title: value } }))} placeholder="عنوان المزية" placeholderTextColor={colors.textMuted} />
            <TextInput style={styles.input} value={featureDrafts[feature.id]?.value ?? feature.value} onChangeText={(value) => setFeatureDrafts((current) => ({ ...current, [feature.id]: { ...(current[feature.id] ?? { title: feature.title }), value } }))} placeholder="قيمة المزية" placeholderTextColor={colors.textMuted} />
            <Pressable onPress={() => { void adminService.deletePricingFeature(feature.id).then(() => load()).catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر حذف المزية.")); }}><Text style={styles.deleteFeature}>حذف المزية</Text></Pressable>
          </View>)}
          <Pressable onPress={() => { void adminService.createPricingFeature({ planId: plan.id, title: "مزية جديدة", value: "اكتب قيمة المزية" }).then(() => load()).catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر إضافة المزية.")); }} style={styles.addFeature}><Text style={styles.addFeatureText}>＋ إضافة مزية</Text></Pressable>
        </Card>;
      })}
    </>}
  </ScrollView>;
}

export function CircuitBreakerAdminScreen() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}><PageHeader title="قاطع الدائرة" /><Card><Text style={styles.sectionTitle}>غير مكتمل في تطبيق Flutter الحالي</Text><Text style={styles.detail}>المكوّن الحالي في Flutter يعرض ثلاثة تنبيهات ثابتة مع أزرار بلا تنفيذ. لذلك لم تُنقل بيانات تجريبية ولم تُعرض إجراءات إعادة تفعيل أو حذف غير مدعومة هنا.</Text><Text style={styles.detail}>لرؤية صحة النماذج الفعلية واستخدام إجراء إعادة الضبط المدعوم، افتح شاشة «النماذج والتوجيه».</Text><Link href="/admin/models" asChild><Pressable><Text style={styles.link}>الانتقال إلى النماذج والتوجيه</Text></Pressable></Link></Card></ScrollView>;
}

export function AgentsAdminScreen() {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [gmailModelId, setGmailModelId] = useState<number | null>(null);
  const [freeTimeout, setFreeTimeout] = useState("5000");
  const [fallbackTimeout, setFallbackTimeout] = useState("30000");
  const [parallel, setParallel] = useState("10");
  const [paidFallback, setPaidFallback] = useState(true);
  const [autoRestrict, setAutoRestrict] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const result = await adminService.getModelsOverview();
      setModels(result.models as ModelRow[]);
      const config = result.settings as Record<string, unknown> | null;
      setSettings(config);
      if (config) {
        const gmailId = Number(config.gmail_task_model_id);
        setGmailModelId(Number.isSafeInteger(gmailId) && gmailId > 0 ? gmailId : null);
        setFreeTimeout(String(config.free_race_timeout_ms ?? 5000));
        setFallbackTimeout(String(config.paid_fallback_timeout_ms ?? 30000));
        setParallel(String(config.max_parallel_free_models ?? 10));
        setPaidFallback(config.paid_fallback_enabled === true);
        setAutoRestrict(config.health_auto_restrict_enabled !== false);
      }
    } catch { setError("تعذر تحميل إعدادات الوكيل المركزي والنماذج المؤهلة."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const saveGmailModel = async () => {
    setBusy(true); setError(null);
    try { await adminService.updateGmailTaskModel(gmailModelId); await load(); }
    catch { setError("تعذر حفظ نموذج موصل Gmail. تحقق من صلاحيات الإدارة."); }
    finally { setBusy(false); }
  };

  const saveSettings = async () => {
    const free = Number(freeTimeout), fallback = Number(fallbackTimeout), count = Number(parallel);
    if (!Number.isInteger(free) || free < 1000 || free > 30000 || !Number.isInteger(fallback) || fallback < 1000 || fallback > 120000 || !Number.isInteger(count) || count < 1 || count > 50) {
      setError("المهلة المجانية 1000–30000، مهلة البديل 1000–120000، والتوازي 1–50."); return;
    }
    setBusy(true); setError(null);
    try {
      await adminService.updateRouterSettings({ free_race_timeout_ms: free, paid_fallback_timeout_ms: fallback, max_parallel_free_models: count, paid_fallback_enabled: paidFallback, health_auto_restrict_enabled: autoRestrict });
      await load();
    } catch { setError("تعذر حفظ إعدادات توجيه الوكيل المركزي."); }
    finally { setBusy(false); }
  };

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <PageHeader title="الوكيل المركزي" />
    <Card>
      <Text style={styles.sectionTitle}>عقل تنفيذي واحد لـ Solina</Text>
      <Text style={styles.detail}>كل الطلبات تبدأ من الوكيل المركزي. التخطيط والتنفيذ والمراجعة والتلخيص وظائف داخلية يستدعيها عند الحاجة، وليست مساعدين مستقلين أو أنظمة تتخذ قرارات متنافسة.</Text>
      <Text style={styles.detail}>النماذج هنا تُسند إلى وظائف داخلية فقط. لن تُنشأ وكلاء منفصلة أو تعليمات متعارضة.</Text>
      <Link href="/admin/models" asChild><Pressable><Text style={styles.link}>فتح كتالوج النماذج والأسعار</Text></Pressable></Link>
    </Card>
    <ErrorText>{error}</ErrorText>
    {loading ? <ActivityIndicator color={colors.primary} /> : <>
      {settings ? <GmailModelPickerCard models={models} selectedModelId={gmailModelId} onSelect={setGmailModelId} onSave={() => void saveGmailModel()} busy={busy} /> : null}
      {settings ? <Card>
        <View style={styles.settingsHeading}><View style={styles.sectionIcon}><Text style={styles.sectionIconText}>⚙</Text></View><View style={styles.settingsHeadingText}><Text style={styles.sectionTitle}>إعدادات توجيه الوكيل</Text><Text style={styles.detail}>إعدادات تنفيذ مشتركة؛ لا تنشئ أنظمة أو وكلاء مستقلة.</Text></View></View>
        <View style={styles.settingsFields}>
          <NumberField label="مهلة اختيار النموذج (ms)" value={freeTimeout} onChange={setFreeTimeout} />
          <NumberField label="مهلة البديل (ms)" value={fallbackTimeout} onChange={setFallbackTimeout} />
          <NumberField label="أقصى نماذج متوازية" value={parallel} onChange={setParallel} />
        </View>
        <View style={styles.settingsToggles}><Toggle label="السماح بالبديل المدفوع" value={paidFallback} onChange={setPaidFallback} /><Toggle label="استبعاد النموذج عند تراجع الصحة" value={autoRestrict} onChange={setAutoRestrict} /></View>
        <PrimaryButton label={busy ? "جارٍ الحفظ…" : "حفظ إعدادات الوكيل"} onPress={() => void saveSettings()} disabled={busy} />
      </Card> : null}
    </>}
  </ScrollView>;
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput style={styles.input} value={value} onChangeText={onChange} keyboardType="numeric" /></View>;
}
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange(value: boolean): void }) {
  const { colors } = useSulyTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return <View style={styles.toggle}><Text style={styles.label}>{label}</Text><Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} /></View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: "100%", maxWidth: 1000, alignSelf: "center", padding: 20, gap: 12 },
  modelListHeader: { width: "100%", gap: 12 },
  batchCopy: { flex: 1, gap: 4 },
  batchSummary: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 12, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 10 },
  listLoading: { marginVertical: 32 },
  healthProbeHeading: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 11 },
  providerFormHeading: { flexDirection: "row-reverse", alignItems: "center", gap: 11, marginBottom: 8 },
  providerFormHeadingText: { flex: 1, gap: 3 },
  providerGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8 },
  providerTile: { borderWidth: 1, borderColor: colors.divider, borderRadius: 14, backgroundColor: colors.cardBackground, padding: 10, minHeight: 190, justifyContent: "space-between", gap: 7 },
  providerTileTop: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  providerTileInfo: { alignItems: "flex-end", gap: 4, flex: 1, justifyContent: "center" },
  providerTileActions: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-around", borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 5 },
  providerTileAction: { width: 32, height: 32, borderWidth: 1, borderColor: colors.divider, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  providerCardHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  providerIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated },
  providerIconText: { color: colors.primary, fontSize: 19, fontWeight: "700" },
  providerHeaderText: { flex: 1, gap: 3, alignItems: "flex-end" },
  providerStatsRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, paddingVertical: 5 },
  providerStat: { color: colors.textSecondary, fontSize: 11, backgroundColor: colors.surfaceElevated, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  providerRestrictedStat: { color: colors.warning, fontSize: 11, backgroundColor: colors.surfaceElevated, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  providerExpandAction: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 6 },
  providerModelsList: { gap: 9, paddingTop: 7 },
  providerModelRow: { borderWidth: 1, borderColor: colors.divider, borderRadius: 11, padding: 11, gap: 6, backgroundColor: colors.cardBackground },
  providerModelHeader: { flexDirection: "row-reverse", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  providerModelInfo: { flex: 1, alignItems: "flex-end", gap: 2 },
  providerModelName: { color: colors.textPrimary, fontSize: 13, fontWeight: "700", textAlign: "right" },
  providerModelIdentifier: { color: colors.textMuted, fontSize: 11, textAlign: "right" },
  probeFeedback: { borderRightWidth: 3, borderRightColor: colors.primary, backgroundColor: colors.surfaceElevated, borderRadius: 5, paddingHorizontal: 8 },
  header: { minHeight: 56, flexDirection: "column", alignItems: "stretch", justifyContent: "center", gap: 5, marginBottom: 4 },
  headerBreadcrumbs: { alignItems: "center", gap: 7, justifyContent: "flex-start" },
  breadcrumbSeparator: { color: colors.textMuted, fontSize: 10 },
  breadcrumbSection: { color: colors.textMuted, fontSize: 10, fontWeight: "600" },
  back: { color: colors.accent, fontSize: 10, fontWeight: "700" },
  pageTitle: { color: colors.textPrimary, fontSize: 22, fontWeight: "700", textAlign: "right" },
  explainer: { color: colors.textSecondary, lineHeight: 21, textAlign: "right", marginBottom: 8 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, borderRadius: 16, padding: 16, gap: 12 },
  cardTitle: { color: colors.textPrimary, fontWeight: "700", fontSize: 16, textAlign: "right" },
  sectionTitle: { color: colors.textPrimary, fontWeight: "700", fontSize: 18, textAlign: "right" },
  settingsHeading: { flexDirection: "row-reverse", alignItems: "center", gap: 11, marginBottom: 4 },
  settingsHeadingText: { flex: 1, gap: 3 },
  sectionIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated },
  sectionIconText: { color: colors.primary, fontSize: 19, fontWeight: "700" },
  settingsFields: { gap: 2, paddingVertical: 6 },
  settingsToggles: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 6 },
  modelsSectionHeader: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginTop: 8, gap: 10 },
  modelsTableHeader: { minWidth: 1160, flexDirection: "row-reverse", alignItems: "center", backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.divider, borderRadius: 7, paddingVertical: 7, marginTop: 5 },
  modelTableScroller: { flexGrow: 0 },
  modelTableRow: { minWidth: 1160, flexDirection: "row-reverse", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.divider, backgroundColor: colors.surface },
  modelsTableName: { width: 225, paddingHorizontal: 8, alignItems: "flex-end" },
  modelsTableCapabilities: { width: 125, flexDirection: "row-reverse", flexWrap: "wrap", gap: 5, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  capabilityIconButton: { width: 25, height: 25, borderWidth: 1, borderColor: colors.divider, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  modelsTablePrice: { width: 135, alignItems: "center", justifyContent: "center", paddingHorizontal: 5, gap: 2 },
  modelsTableMetric: { width: 90, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  modelsTableActions: { width: 275, flexDirection: "row-reverse", flexWrap: "wrap", gap: 4, alignItems: "center", paddingHorizontal: 5 },
  modelTableSub: { color: colors.textMuted, fontSize: 8, textAlign: "right", maxWidth: 205 },
  modelMetricValue: { color: colors.textPrimary, fontSize: 10, fontWeight: "800" },
  agentsTable: { maxHeight: 420, borderWidth: 1, borderColor: colors.divider, borderRadius: 8, backgroundColor: colors.surface },
  agentsTableHeader: { minWidth: 720, flexDirection: "row-reverse", backgroundColor: colors.surfaceElevated, borderBottomWidth: 1, borderBottomColor: colors.divider },
  agentRow: { minWidth: 720, minHeight: 58, flexDirection: "row-reverse", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.divider },
  agentNameCell: { width: 300, paddingHorizontal: 9, paddingVertical: 7, alignItems: "flex-end" },
  agentRoleCell: { width: 110, paddingHorizontal: 9, paddingVertical: 7, textAlign: "right" },
  agentModelsCell: { width: 230, paddingHorizontal: 9, paddingVertical: 7, textAlign: "right" },
  agentActionCell: { width: 80, paddingHorizontal: 9, paddingVertical: 7, alignItems: "center" },
  modelsHeadingCopy: { flex: 1, gap: 3 },
  totalBadge: { borderRadius: 20, backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.divider, paddingHorizontal: 10, paddingVertical: 5 },
  totalBadgeText: { color: colors.textSecondary, fontSize: 11, fontWeight: "700" },
  modelSearchInput: { flex: 1, marginVertical: 0 },
  searchGlyph: { color: colors.primary, fontSize: 20, fontWeight: "700" },
  filterRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingVertical: 3 },
  filterChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface },
  filterChipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  filterTextSelected: { color: colors.onPrimary },
  resultsCount: { color: colors.textMuted, fontSize: 11, textAlign: "right", marginTop: -4 },
  emptyIcon: { color: colors.textMuted, fontSize: 26, textAlign: "center" },
  modelCardHeader: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 10 },
  scoreSquare: { width: 42, height: 42, borderRadius: 8, backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.primary, alignItems: "center", justifyContent: "center" },
  scoreText: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  modelNameBlock: { flex: 1, gap: 3, alignItems: "flex-end" },
  statusBadge: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1 },
  statusEnabled: { backgroundColor: colors.surfaceElevated, borderColor: colors.success },
  statusDisabled: { backgroundColor: colors.surfaceElevated, borderColor: colors.divider },
  statusRestricted: { backgroundColor: colors.surfaceElevated, borderColor: colors.warning },
  statusBadgeText: { fontSize: 11, fontWeight: "700" },
  statusEnabledText: { color: colors.success },
  statusDisabledText: { color: colors.textMuted },
  statusRestrictedText: { color: colors.warning },
  modelMetaRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 7 },
  metaBadge: { backgroundColor: colors.surfaceElevated, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  metaBadgeText: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  modelDetailsBox: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 7, gap: 2 },
  warningBox: { backgroundColor: colors.surfaceElevated, borderRightWidth: 3, borderRightColor: colors.warning, paddingHorizontal: 9, borderRadius: 5 },
  detailsAction: { borderWidth: 1, borderColor: colors.divider, borderRadius: 9, paddingHorizontal: 9 },
  detail: { color: colors.textSecondary, fontSize: 13, lineHeight: 20, textAlign: "right" },
  label: { color: colors.textSecondary, textAlign: "right", flex: 1 },
  input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.inputBackground, paddingHorizontal: 12, color: colors.textPrimary, textAlign: "auto", marginVertical: 4 },
  field: { marginTop: 5 },
  featureEditor: { gap: 2, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 8 },
  addFeature: { minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.primary, alignItems: "center", justifyContent: "center" },
  addFeatureText: { color: colors.primary, fontWeight: "700" },
  deleteFeature: { color: colors.error, textAlign: "right", paddingVertical: 5 },
  toggle: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  preset: { borderRadius: 12, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.inputBackground, paddingVertical: 10, paddingHorizontal: 14, marginRight: 8, marginBottom: 8 },
  presetSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  presetText: { color: colors.textPrimary, fontSize: 13, fontWeight: "600" },
  presetTextSelected: { color: colors.onPrimary },
  hint: { color: colors.textMuted, fontSize: 12, textAlign: "right", marginVertical: 6 },
  pill: { borderRadius: 20, borderWidth: 1, borderColor: colors.divider, paddingVertical: 7, paddingHorizontal: 10 },
  pillSelected: { borderColor: colors.primary, backgroundColor: colors.surfaceElevated },
  pillText: { color: colors.textPrimary, fontSize: 12 },
  button: { minHeight: 42, borderRadius: 9, backgroundColor: colors.primary, paddingHorizontal: 12, justifyContent: "center", alignItems: "center", marginTop: 7 },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.onPrimary, fontWeight: "700", textAlign: "center" },
  error: { color: colors.error, textAlign: "right", marginVertical: 6 },
  success: { color: colors.success, textAlign: "right" },
  warning: { color: colors.warning, textAlign: "right", marginVertical: 5 },
  link: { color: colors.accent, paddingVertical: 5 },
  sectionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 },
  searchWrap: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 },
  idText: { color: colors.textMuted, fontSize: 11, textAlign: "right" },
  modalBackdrop: { flex: 1, backgroundColor: colors.modalOverlay, justifyContent: "center", alignItems: "center", padding: 20 },
  modalCard: { width: "100%", maxWidth: 600, backgroundColor: colors.surface, borderRadius: 16, padding: 18, gap: 10 },
  modalScrollContent: { maxHeight: "90%", width: "100%" },
  modalClose: { alignItems: "center", padding: 8, marginTop: 12 },
  modalHeading: { flexDirection: "row-reverse", alignItems: "center", gap: 10, paddingBottom: 9, borderBottomWidth: 1, borderBottomColor: colors.divider },
  modalHeadingText: { flex: 1, gap: 3 },
  attemptsHeading: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  attemptMeta: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 12 },
  attemptStatus: { fontSize: 12, fontWeight: "700" },
  attemptRow: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 3 },
});
