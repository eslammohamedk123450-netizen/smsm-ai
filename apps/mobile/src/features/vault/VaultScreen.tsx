import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { AppLogo } from "../../components/ui/AppLogo";
import { useAuth } from "../auth/auth-provider";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useToast } from "../../components/ui/Toast";
import { groupDepositsByService, liveGrants, personFacingNote, plainAction, splitDeposits } from "./vault-copy";
import { slugifySlotKey, vaultService, type VaultDeposit, type VaultDepositPartyRow, type VaultEntry, type VaultGrant, type VaultPermissionRequest } from "./vault-service";
import {
  Chip,
  CopyControl,
  EmptyState,
  FieldLabel,
  Hint,
  IconButton,
  PrimaryButton,
  SearchField,
  SecondaryButton,
  SectionCard,
  StatTile,
  VaultHeader,
  VaultInput,
  useVaultKit,
} from "./vault-ui";
import { surfaceHumanMessage } from "../../lib/errors/human-message";

// Every failure this screen shows is reported with where it happened, in one place.
const humanMessage = surfaceHumanMessage("library");

const STATUS_LABEL: Record<VaultGrant["status"], string> = {
  active: "ساري",
  consumed: "استُهلك",
  revoked: "ملغي",
  expired: "منتهي",
};

const REQUEST_STATE_LABEL: Record<string, string> = {
  once: "اتسمح مرة",
  always: "اتسمح دايمًا",
  denied: "اترفض",
  open: "مستني ردك",
};

export default function VaultScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useSulyTheme();
  const kit = useVaultScreenStyles();
  const { show } = useToast();
  const { width } = useWindowDimensions();
  const wide = width >= 980;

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
  const [query, setQuery] = useState("");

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
      setError(humanMessage(cause, true, "تعذّر تحميل الخزنة."));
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
      show("اكتب على الأقل استخدامًا واحدًا مسموحًا به", "error");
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
      show(humanMessage(cause, true, "تعذّر إنشاء رابط الإضافة."), "error");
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
                show(humanMessage(cause, true, "تعذّر حذف السر."), "error");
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
        show(humanMessage(cause, true, "تعذّر إلغاء الإذن."), "error");
      } finally {
        setBusy(null);
      }
    })();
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
      show(humanMessage(cause, true, "تعذّر إنشاء مفتاح الإيداع."), "error");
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
      show(humanMessage(cause, true, "تعذّر إلغاء مفتاح الإيداع."), "error");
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
      show(humanMessage(cause, true, "تعذّر قبول الإيداع."), "error");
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
      show(humanMessage(cause, true, "تعذّر حذف الإيداع."), "error");
    } finally {
      setBusy(null);
    }
  };

  const activeGrants = grants.filter((grant) => grant.status === "active");
  const entrySlots = useMemo(() => new Set(entries.map((entry) => entry.slotKey)), [entries]);
  const depositSplit = splitDeposits(deposits);
  const duplicateDeposits = useMemo(
    () => new Set(depositSplit.duplicates.map((deposit) => deposit.depositId)),
    [depositSplit],
  );
  const workingGrants = liveGrants(activeGrants, entrySlots);
  // A second key for the same service on the same account takes from the same allowance and helps
  // nothing, so it is not a decision; the same service on another account is how he gets more
  // allowance, so those all wait as real ones.
  const pendingDeposits = depositSplit.pendingWaiting;
  const searching = query.trim().length > 0;
  const needle = query.trim().toLowerCase();

  const matches = (...values: Array<string | string[] | null | undefined>) =>
    values.some((value) => {
      if (!value) return false;
      const haystack = Array.isArray(value) ? value.join(" ") : value;
      return haystack.toLowerCase().includes(needle);
    });

  const visibleEntries = searching
    ? entries.filter((entry) => matches(entry.label, entry.slotKey, entry.allowedActions, entry.description))
    : entries;
  const visibleDeposits = searching
    ? deposits.filter((deposit) => matches(deposit.service, deposit.account, deposit.partyLabel, deposit.note))
    : [
        ...groupDepositsByService(depositSplit.waiting).flatMap((group) => group.deposits),
        ...depositSplit.history,
        ...depositSplit.duplicates,
      ];
  const visibleParties = searching ? parties.filter((party) => matches(party.label)) : parties;
  const visibleGrants = searching ? grants.filter((grant) => matches(grant.label, grant.actionKey)) : grants;
  const visibleRequests = searching ? requests.filter((request) => matches(request.label, request.actionKey)) : requests;

  if (!user) {
    return (
      <SafeAreaView style={[kit.screen, { backgroundColor: colors.background }]}>
        <View style={kit.centered}>
          <AppLogo size={64} />
          <Text style={[kit.centerTitle, { color: colors.textPrimary }]}>سجّل الدخول تشوف خزنتك</Text>
          <Text style={[kit.centerBody, { color: colors.textSecondary }]}>
            الخزنة مربوطة بحسابك، ومحتواها مايتفتحش من غير تسجيل الدخول.
          </Text>
          <PrimaryButton label="تسجيل الدخول" onPress={() => router.push("/login" as never)} />
        </View>
      </SafeAreaView>
    );
  }

  const secretsCard = (
    <SectionCard
      icon="key-outline"
      title="الأسرار"
      count={visibleEntries.length}
      action={{ label: showAdd ? "إلغاء" : "ضيف سر", icon: showAdd ? "close" : "add", onPress: () => setShowAdd((value) => !value), active: showAdd }}
    >
      {showAdd ? (
        <View style={kit.form}>
          <View style={kit.field}>
            <FieldLabel>اسم السر</FieldLabel>
            <VaultInput value={label} onChangeText={setLabel} placeholder="مفتاح خدمة البحث" />
          </View>
          <View style={kit.field}>
            <FieldLabel>مسموح يتستخدم في إيه (بينهم فاصلة)</FieldLabel>
            <VaultInput value={actions} onChangeText={setActions} placeholder="web.search" mono />
          </View>
          <View style={kit.field}>
            <FieldLabel>أقصى عدد استخدامات</FieldLabel>
            <VaultInput value={maxUses} onChangeText={setMaxUses} placeholder="100" />
          </View>
          <Hint>هنعملك رابط لمرة واحدة صالح ٣٠ دقيقة. القيمة بتتكتب في صفحة الرابط، مش في الشات.</Hint>
          <PrimaryButton label="اعمل رابط الإضافة" onPress={() => void addSecret()} loading={busy === "create"} />
        </View>
      ) : null}

      {loading && entries.length === 0 ? (
        <View style={kit.loadingBlock}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[kit.centerBody, { color: colors.textMuted }]}>بنجيب خزنتك…</Text>
        </View>
      ) : null}

      {!loading && visibleEntries.length === 0 ? (
        searching ? (
          <EmptyState icon="search-outline" title="مفيش حاجة بالاسم ده" body="جرّب اسم تاني، أو امسح البحث تشوف كل حاجة." />
        ) : (
          <EmptyState
            icon="shield-checkmark-outline"
            title="الخزنة فاضية"
            body="ضيف أول سر، وهيوصلك رابط تكتب فيه القيمة بره الشات. بعد كده مفيش حد يقراها — لا أنت ولا الوكيل."
            actionLabel="ضيف أول سر"
            onAction={() => setShowAdd(true)}
          />
        )
      ) : null}

      {visibleEntries.map((entry, index) => (
        <View key={entry.slotKey} style={[kit.entryRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
          <View style={[kit.entryHead, { ...kit.rowStyle }]}>
            <View style={[kit.monogram, { backgroundColor: colors.surfaceElevated }]}>
              <Text style={[kit.monogramText, { color: colors.textPrimary }]}>{entry.label.trim().charAt(0) || "•"}</Text>
            </View>
            <View style={[kit.entryTitleBlock, { ...kit.rowStyle }]}>
              <Text style={[kit.rowTitle, { color: colors.textPrimary, textAlign: kit.align }]} numberOfLines={1}>{entry.label}</Text>
            </View>
            <IconButton icon="trash-outline" accessibilityLabel={`حذف ${entry.label}`} onPress={() => removeEntry(entry)} disabled={busy === entry.slotKey} />
          </View>
          <View style={[kit.chipRow, { ...kit.rowStyle }]}>
            <Chip icon="repeat-outline" label={`${entry.usesCount} من ${entry.maxUses} استخدام`} />
            {entry.allowedActions.map((action) => <Chip key={action} label={plainAction(action)} />)}
          </View>
        </View>
      ))}
    </SectionCard>
  );

  const depositsCard = (
    <SectionCard icon="arrow-down-circle-outline" title="إيداعات من برّه" count={pendingDeposits}>
      <Hint>
        جهة برّه تودع سر في خزنتك وما تقراش حاجة منها. اللي يوصل يفضل مستني لحد ما تقبله أنت وتحدد يتستخدم في إيه. نفس الخدمة على حساب تاني فرصة زيادة استهلاك وبتفضل مستنية؛ نفس الحساب تاني بيتحط «مكرر» ومش مستني منك حاجة.
      </Hint>

      {!loading && visibleDeposits.length === 0 ? (
        searching ? (
          <EmptyState icon="search-outline" title="مفيش إيداعات بالاسم ده" body="جرّب كلمة تانية أو امسح البحث." />
        ) : (
          <EmptyState icon="arrow-down-circle-outline" title="لسه مفيش إيداعات" body="لما جهة تودع مفتاح، هيظهر هنا وانت اللي تقرر تبعته فين." />
        )
      ) : null}

      {visibleDeposits.map((deposit, index) => {
        const duplicate = deposit.state === "pending" && duplicateDeposits.has(deposit.depositId);
        const groupStart = !searching && deposit.state === "pending" && !duplicate
          && (index === 0 || visibleDeposits[index - 1].service !== deposit.service);
        return (
        <View key={deposit.depositId} style={[kit.rowStack, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
          {groupStart ? (
            <Text style={[kit.rowMeta, { color: colors.textMuted, textAlign: kit.align }]}>
              {deposit.service} · {depositSplit.waiting.filter((row) => row.service === deposit.service).length}
            </Text>
          ) : null}
          <View style={[kit.rowTitleLine, { ...kit.rowStyle }]}>
            <Text style={[kit.rowTitle, { color: colors.textPrimary, textAlign: kit.align }]} numberOfLines={1}>
              {deposit.service} — {deposit.account}
            </Text>
            {deposit.state === "pending"
              ? (duplicate ? <Chip label="مكرر" tone="muted" /> : <Chip label="مستني قرارك" tone="pending" />)
              : <Chip label={deposit.state === "adopted" ? "مقبول" : "محذوف"} />}
          </View>
          <Text style={[kit.rowMeta, { color: colors.textMuted, textAlign: kit.align }]}>
            من {deposit.partyLabel} · {formatShortDate(deposit.createdAt)} · {deposit.valueLength} حرف
          </Text>
          {personFacingNote(deposit.note) ? <Text style={[kit.rowMeta, { color: colors.textSecondary, textAlign: kit.align }]}>{personFacingNote(deposit.note)}</Text> : null}

          {adoptFor === deposit.depositId ? (
            <View style={kit.form}>
              <View style={kit.field}>
                <FieldLabel>اسمه في خزنتك</FieldLabel>
                <VaultInput value={adoptSlot} onChangeText={setAdoptSlot} mono />
              </View>
              <View style={kit.field}>
                <FieldLabel>مسموح يتستخدم في إيه (بينهم فاصلة)</FieldLabel>
                <VaultInput value={adoptActions} onChangeText={setAdoptActions} placeholder="web.search" mono />
              </View>
              <View style={kit.field}>
                <FieldLabel>أقصى عدد استخدامات</FieldLabel>
                <VaultInput value={adoptUses} onChangeText={setAdoptUses} placeholder="100" />
              </View>
              <View style={[kit.actionRow, { ...kit.rowStyle }]}>
                <PrimaryButton label="اقبله في الخزنة" onPress={() => void adopt(deposit)} loading={busy === deposit.depositId} />
                <SecondaryButton label="إلغاء" onPress={() => setAdoptFor(null)} />
              </View>
            </View>
          ) : deposit.state === "pending" && !duplicate ? (
            <View style={[kit.actionRow, { ...kit.rowStyle }]}>
              <SecondaryButton label="اقبله في الخزنة" icon="checkmark-circle-outline" onPress={() => startAdopt(deposit)} />
              <SecondaryButton label="امسح" icon="trash-outline" onPress={() => void discard(deposit)} disabled={busy === deposit.depositId} />
            </View>
          ) : null}
        </View>
        );
      })}

      <View style={[kit.subSection, { borderTopColor: colors.divider }]}>
        <View style={[kit.rowTitleLine, { ...kit.rowStyle }]}>
          <Text style={[kit.subTitle, { color: colors.textPrimary, textAlign: kit.align }]}>مفاتيح الإيداع</Text>
          <Text style={[kit.rowMeta, { color: colors.textMuted }]}>{visibleParties.length}</Text>
        </View>
        <Hint>المفتاح بيدي الجهة إذن تودع بس. مايقراش سر موجود، ومايشوفش خزنتك.</Hint>

        {partyLink ? (
          <View style={[kit.linkBox, { borderColor: colors.divider, backgroundColor: colors.background }]}>
            <Text style={[kit.linkLabel, { color: colors.textSecondary, textAlign: kit.align }]}>رابط التسليم</Text>
            <Text selectable style={[kit.linkText, { color: colors.textPrimary }]} numberOfLines={2}>{partyLink.url}</Text>
            <View style={[kit.actionRow, { ...kit.rowStyle }]}>
              <CopyControl value={partyLink.url} />
              <Text style={[kit.rowMeta, { color: colors.textMuted }]}>ينتهي {formatShortDate(partyLink.expiresAt)}</Text>
            </View>
          </View>
        ) : null}

        <View style={kit.field}>
          <FieldLabel>اسم الجهة</FieldLabel>
          <View style={[kit.inlineForm, { ...kit.rowStyle }]}>
            <View style={kit.inlineInput}>
              <VaultInput value={partyLabel} onChangeText={setPartyLabel} placeholder="Polt" />
            </View>
            <SecondaryButton label="اعمل مفتاح" icon="add" onPress={() => void createDepositParty()} disabled={busy === "party"} />
          </View>
        </View>

        {visibleParties.map((party, index) => (
          <View key={party.partyId} style={[kit.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
            <View style={kit.rowMain}>
              <View style={[kit.rowTitleLine, { ...kit.rowStyle }]}>
                <Text style={[kit.rowTitle, { color: colors.textPrimary, textAlign: kit.align }]} numberOfLines={1}>{party.label}</Text>
                <Chip label={party.revokedAt ? "ملغي" : "ساري"} tone={party.revokedAt ? "muted" : "strong"} />
              </View>
              <Text style={[kit.rowMeta, { color: colors.textMuted, textAlign: kit.align }]}>
                أودع {party.depositCount} من {party.maxDeposits}
                {party.revokedAt ? ` · اتلغى ${formatShortDate(party.revokedAt)}` : ""}
              </Text>
            </View>
            {party.revokedAt ? null : (
              <IconButton
                icon="close-circle-outline"
                accessibilityLabel={`الغِ مفتاح ${party.label}`}
                onPress={() => void revokeParty(party)}
                disabled={busy === party.partyId}
              />
            )}
          </View>
        ))}
      </View>
    </SectionCard>
  );

  const grantsCard = (
    <SectionCard icon="finger-print-outline" title="الأذونات" count={workingGrants.length}>
      {!loading && visibleGrants.length === 0 ? (
        <EmptyState
          icon="finger-print-outline"
          title={searching ? "مفيش أذونات بالاسم ده" : "لسه مفيش أذونات"}
          body={searching ? "جرّب كلمة تانية أو امسح البحث." : "أول ما تسمح باستخدام سر، الإذن يظهر هنا وتقدر تلغيه في أي وقت."}
        />
      ) : null}
      {visibleGrants.map((grant, index) => (
        <View key={grant.grantId} style={[kit.entryRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
          <View style={[kit.entryHead, { ...kit.rowStyle }]}>
            <View style={[kit.entryTitleBlock, { ...kit.rowStyle }]}>
              <Text style={[kit.rowTitle, { color: colors.textPrimary, textAlign: kit.align }]} numberOfLines={1}>{grant.label}</Text>
              <Chip label={STATUS_LABEL[grant.status]} tone={grant.status === "active" ? "strong" : "muted"} />
              {grant.status === "active" && !entrySlots.has(grant.slotKey)
                ? <Chip label="السر مش موجود" tone="muted" />
                : null}
            </View>
            {grant.status === "active" ? (
              <IconButton icon="close-circle-outline" accessibilityLabel={`الغِ إذن ${grant.actionKey}`} onPress={() => revoke(grant)} disabled={busy === grant.grantId} />
            ) : null}
          </View>
          <View style={[kit.chipRow, { ...kit.rowStyle }]}>
            <Chip label={plainAction(grant.actionKey)} />
            <Chip icon="time-outline" label={grant.scope === "once" ? "مرة واحدة" : "دايمًا"} />
            <Chip label={`${grant.usesCount} من ${grant.usesLimit}`} />
            <Chip
              icon={grant.grantedVia === "adoption" ? "shield-checkmark-outline" : "checkmark-done-outline"}
              label={grant.grantedVia === "adoption" ? "منحتها وقت التبني" : "منحتها على طلب الوكيل"}
            />
          </View>
        </View>
      ))}
    </SectionCard>
  );

  const requestsCard = (
    <SectionCard icon="time-outline" title="سجل الطلبات" count={visibleRequests.length}>
      {!loading && visibleRequests.length === 0 ? (
        <EmptyState icon="time-outline" title="مفيش طلبات" body="لما الوكيل يطلب يستخدم سر، الطلب يبان هنا مع قرارك." />
      ) : null}
      {visibleRequests.map((request, index) => (
        <View key={request.requestId} style={[kit.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider }]}>
          <View style={kit.rowMain}>
            <View style={[kit.rowTitleLine, { ...kit.rowStyle }]}>
              <Text style={[kit.rowTitle, { color: colors.textPrimary, textAlign: kit.align }]} numberOfLines={1}>{request.label}</Text>
              <Chip label={REQUEST_STATE_LABEL[request.state] ?? "منتهي"} />
            </View>
            <View style={[kit.chipRow, { ...kit.rowStyle }]}>
              <Chip label={plainAction(request.actionKey)} />
              <Chip label={formatShortDate(request.createdAt)} />
            </View>
            {request.reason ? <Text style={[kit.rowMeta, { color: colors.textMuted, textAlign: kit.align }]}>{request.reason}</Text> : null}
          </View>
        </View>
      ))}
    </SectionCard>
  );

  return (
    <SafeAreaView style={[kit.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={kit.content} keyboardShouldPersistTaps="handled">
        <View style={kit.shell}>
          <VaultHeader
            title="الخزنة"
            subtitle="مفاتيحك محفوظة هنا للاستخدام بس. مفيش زرار يعرضها أو ينسخها — لا لك ولا للوكيل، وده مقصود."
            actionLabel="الحساب"
            onAction={() => router.push("/settings" as never)}
            compact={width < 700}
          />

          <View style={[kit.statsRow, kit.rowStyle, wide && kit.statsRowWide]}>
            <StatTile icon="key-outline" value={String(entries.length)} label="سر محفوظ" />
            <StatTile icon="finger-print-outline" value={String(workingGrants.length)} label="إذن شغال" />
            <StatTile icon="arrow-down-circle-outline" value={String(pendingDeposits)} label="مستني قرارك" />
          </View>

          <SecondaryButton
            label="صحة المفاتيح"
            icon="pulse-outline"
            onPress={() => router.push("/key-health" as never)}
          />

          <SearchField value={query} onChangeText={setQuery} placeholder="دوّر على سر أو جهة" />

          {error ? <Text style={[kit.errorText, { color: colors.error }]}>{error}</Text> : null}

          {wide ? (
            <View style={[kit.columns, { ...kit.rowStyle }]}>
              <View style={kit.columnMain}>{secretsCard}{grantsCard}{requestsCard}</View>
              <View style={kit.columnSide}>{depositsCard}</View>
            </View>
          ) : (
            <View style={kit.stack}>{secretsCard}{depositsCard}{grantsCard}{requestsCard}</View>
          )}

          <View style={[kit.footer, { ...kit.rowStyle }]}>
            <Ionicons name="lock-closed-outline" size={13} color={colors.textMuted} />
            <Text style={[kit.footerText, { color: colors.textMuted, textAlign: kit.align }]}>
              القيم نفسها مش موجودة في التطبيق. الخزنة بتحفظها في السيرفر، والتطبيق بيشوف الأسماء والعدّادات بس.
            </Text>
          </View>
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

const kitStyles = StyleSheet.create({
  screen: { flex: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  centerTitle: { fontSize: 19, fontWeight: "800", textAlign: "center" },
  centerBody: { fontSize: 12.5, lineHeight: 19, textAlign: "center", maxWidth: 360 },
  errorText: { fontSize: 12.5, textAlign: "center" },
  loadingBlock: { alignItems: "center", gap: 8, paddingVertical: 20 },
  form: { gap: 10, paddingTop: 4 },
  field: { gap: 6 },
  inlineForm: { alignItems: "center", gap: 8 },
  inlineInput: { flex: 1, minWidth: 0 },
  actionRow: { alignItems: "center", gap: 8, flexWrap: "wrap", paddingTop: 2 },
  row: { alignItems: "center", gap: 12, paddingVertical: 13, flexDirection: "row-reverse" },
  entryRow: { gap: 8, paddingVertical: 13 },
  entryHead: { alignItems: "center", gap: 12 },
  entryTitleBlock: { flex: 1, alignItems: "center", gap: 8, minWidth: 0 },
  statsRowWide: { maxWidth: 720 },
  rowStack: { gap: 6, paddingVertical: 13 },
  rowMain: { flex: 1, gap: 6, minWidth: 0 },
  rowTitleLine: { alignItems: "center", gap: 8, flexWrap: "wrap" },
  rowTitle: { fontSize: 14.5, fontWeight: "800", flexShrink: 1 },
  rowCode: { fontSize: 11, fontFamily: "monospace" },
  rowMeta: { fontSize: 11.5, lineHeight: 17 },
  monogram: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  monogramText: { fontSize: 15, fontWeight: "800" },
  meterWrap: { paddingHorizontal: 1 },
  chipRow: { alignItems: "center", gap: 6, flexWrap: "wrap" },
  subSection: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 10, marginTop: 2 },
  subTitle: { fontSize: 13, fontWeight: "800" },
  linkBox: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  linkLabel: { fontSize: 11, fontWeight: "700" },
  linkText: { fontSize: 11.5, fontFamily: "monospace", textAlign: "left" },
  statsRow: { gap: 10 },
  columns: { alignItems: "flex-start", gap: 14 },
  columnMain: { flex: 1.65, gap: 14, minWidth: 0 },
  columnSide: { flex: 1, gap: 14, minWidth: 0 },
  stack: { gap: 14 },
  footer: { alignItems: "center", gap: 8, paddingTop: 6, paddingHorizontal: 4 },
  footerText: { fontSize: 11, lineHeight: 17, flex: 1 },
});

function useVaultScreenStyles() {
  const { styles, align, rowStyle } = useVaultKit();
  return useMemo(() => ({
    ...styles,
    ...kitStyles,
    row: { ...kitStyles.row, ...rowStyle },
    align,
    rowStyle,
  }), [styles, align, rowStyle]);
}
