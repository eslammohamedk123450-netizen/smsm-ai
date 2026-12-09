import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { useSulyTheme } from "../../theme/ThemeProvider";
import { useAppLocale } from "../../theme/LocaleProvider";
import type { ThemePalette } from "../../theme/colors";
import { humanMessage } from "../../lib/errors/human-message";
import { buildInviteLink } from "./invite-link";
import {
  createInvite,
  listMyInvites,
  markInvitesSeen,
  readInviteAllowance,
  type InviteAllowance,
  type InviteRow,
} from "./invites-service";

const EMPTY: InviteAllowance = { invitesLeft: 0, grantedTotal: 0, acceptedTotal: 0, unseenTotal: 0 };

/** `2026-12-10T01:20:00+00:00` reads as `10/12 · 03:20` in the person's own time, without Intl. */
function shortStamp(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} · ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The inviter's side: how many invites are left, one tap to make a link, and the list of who came in
 * through it. Every row here belongs to the signed-in person; the tables behind it stay closed to
 * clients and the functions return only the caller's own links.
 */
export function InvitesScreen() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const router = useRouter();
  const [allowance, setAllowance] = useState<InviteAllowance>(EMPTY);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [freshLink, setFreshLink] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [nextAllowance, rows] = await Promise.all([readInviteAllowance(), listMyInvites()]);
      setAllowance(nextAllowance);
      setInvites(rows);
      if (nextAllowance.unseenTotal > 0) {
        await markInvitesSeen().catch(() => undefined);
        setAllowance({ ...nextAllowance, unseenTotal: 0 });
      }
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "تعذر تحميل الدعوات." : "Could not load the invites."));
    } finally {
      setLoading(false);
    }
  }, [isArabic]);

  useEffect(() => { void refresh(); }, [refresh]);

  const origin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : null;

  const copy = async (link: string) => {
    try {
      await Clipboard.setStringAsync(link);
      setCopied(link);
      setTimeout(() => setCopied(null), 2500);
    } catch (cause) {
      Alert.alert(isArabic ? "النسخ" : "Copy", humanMessage(cause, isArabic, isArabic ? "انسخ الرابط بنفسك." : "Copy the link yourself."));
    }
  };

  const makeLink = async () => {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const outcome = await createInvite();
      if (outcome.kind === "refused") {
        setFreshLink(null);
        setError(outcome.reason === "all_links_open"
          ? (isArabic
            ? "كل دعواتك محجوزة في روابط لسه مفتوحة. لو واحد منهم دخل، الرصيد بيقل ويفتح مكان، أو الغي رابط قديم."
            : "Every invite you have is already in an open link. Once one of them is used the slot frees up, or revoke an old link.")
          : (isArabic
            ? "مبقاش عندك رصيد دعوات. الرصيد بيتجدد لما حد يدعوك، ومش بيتبعت رابط جديد من غير رصيد."
            : "You have no invites left, so a new link would not work. The balance has to come back first."));
        await refresh();
        return;
      }
      const link = buildInviteLink(outcome.code, origin);
      setFreshLink(link);
      await copy(link);
      await refresh();
    } catch (cause) {
      setError(humanMessage(cause, isArabic, isArabic ? "تعذر عمل رابط الدعوة." : "Could not make the invite link."));
    } finally {
      setCreating(false);
    }
  };

  const joined = invites.filter((invite) => invite.joinedAt !== null);
  const open = invites.filter((invite) => invite.joinedAt === null);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{isArabic ? "الدعوات" : "Invites"}</Text>
      <Text style={styles.subtitle}>
        {isArabic
          ? "كل رابط بتعمله بيفتح صفحة دخول بحساب Google. الدعوة بتتحسب من رصيدك لما حد يقبلها، مش لما تعملها."
          : "Every link you make opens a Google sign-in page. An invite is spent when somebody accepts it, not when you make it."}
      </Text>

      <View style={styles.allowanceCard}>
        <View style={styles.allowanceRow}>
          <Text style={styles.allowanceNumber}>{allowance.invitesLeft}</Text>
          <View style={styles.allowanceCopy}>
            <Text style={styles.allowanceLabel}>{isArabic ? "دعوات متبقية" : "Invites left"}</Text>
            <Text style={styles.allowanceHint}>
              {isArabic
                ? `${allowance.acceptedTotal} انضموا · ${open.length} رابط مفتوح`
                : `${allowance.acceptedTotal} joined · ${open.length} open links`}
            </Text>
          </View>
        </View>
        {allowance.unseenTotal > 0 ? (
          <Text style={styles.unseen}>{isArabic ? `${allowance.unseenTotal} حد جديد دخل` : `${allowance.unseenTotal} new`}</Text>
        ) : null}
      </View>

      <Pressable
        onPress={() => void makeLink()}
        disabled={creating}
        style={[styles.primaryButton, creating && styles.buttonDisabled]}
        accessibilityRole="button"
        accessibilityLabel={isArabic ? "اعمل رابط دعوة" : "Make an invite link"}
      >
        {creating
          ? <ActivityIndicator color={colors.background} />
          : <Text style={styles.primaryButtonText}>{isArabic ? "اعمل رابط دعوة" : "Make an invite link"}</Text>}
      </Pressable>

      {freshLink ? (
        <View style={styles.linkCard}>
          <Text style={styles.linkLabel}>{isArabic ? "الرابط جاهز — ابعته لأي حد" : "Ready — send it to anyone"}</Text>
          <Text selectable style={styles.linkValue}>{freshLink}</Text>
          <Pressable onPress={() => void copy(freshLink)} style={styles.secondaryButton} accessibilityRole="button">
            <Ionicons name="copy-outline" size={16} color={colors.primary} />
            <Text style={styles.secondaryButtonText}>
              {copied === freshLink ? (isArabic ? "اتنسخ" : "Copied") : (isArabic ? "انسخ الرابط" : "Copy link")}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {loading ? (
        <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
      ) : (
        <>
          <Text style={styles.section}>{isArabic ? "اللي دخلوا" : "Who joined"}</Text>
          {joined.length === 0 ? (
            <Text style={styles.empty}>{isArabic ? "لسه محدش دخل بلينك." : "Nobody has come in through a link yet."}</Text>
          ) : (
            <View style={styles.listCard}>
              {joined.map((invite, index) => (
                <View key={invite.id} style={[styles.row, index > 0 && styles.rowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
                  <View style={styles.avatar}><Ionicons name="person-outline" size={17} color={colors.textSecondary} /></View>
                  <View style={[styles.rowCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
                    <Text style={styles.rowName}>
                      {invite.joinedName ?? invite.joinedEmail ?? (isArabic ? "حساب جديد" : "New account")}
                    </Text>
                    <Text style={styles.rowMeta}>
                      {[invite.joinedEmail && invite.joinedName ? invite.joinedEmail : null, shortStamp(invite.joinedAt)]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                  <Text style={styles.joinedTag}>{isArabic ? "دخل" : "Joined"}</Text>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.section}>{isArabic ? "روابط مفتوحة" : "Open links"}</Text>
          {open.length === 0 ? (
            <Text style={styles.empty}>{isArabic ? "مفيش روابط مفتوحة." : "No open links."}</Text>
          ) : (
            <View style={styles.listCard}>
              {open.map((invite, index) => {
                const link = buildInviteLink(invite.code, origin);
                return (
                  <Pressable
                    key={invite.id}
                    onPress={() => void copy(link)}
                    style={[styles.row, index > 0 && styles.rowDivider, { flexDirection: isArabic ? "row-reverse" : "row" }]}
                    accessibilityRole="button"
                    accessibilityLabel={isArabic ? "انسخ رابط الدعوة" : "Copy the invite link"}
                  >
                    <View style={styles.avatar}><Ionicons name="link-outline" size={17} color={colors.textSecondary} /></View>
                    <View style={[styles.rowCopy, { alignItems: isArabic ? "flex-end" : "flex-start" }]}>
                      <Text style={styles.rowName}>{invite.code}</Text>
                      <Text style={styles.rowMeta}>{shortStamp(invite.createdAt)}</Text>
                    </View>
                    <Text style={styles.copyTag}>{copied === link ? (isArabic ? "اتنسخ" : "Copied") : (isArabic ? "انسخ" : "Copy")}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </>
      )}

      <Pressable onPress={() => router.push("/home" as never)} style={styles.backButton} accessibilityRole="button">
        <Text style={styles.backButtonText}>{isArabic ? "رجوع" : "Back"}</Text>
      </Pressable>
    </ScrollView>
  );
}

function createStyles(colors: ThemePalette, isArabic: boolean) {
  return StyleSheet.create({
    scroll: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, paddingBottom: 120, gap: 12, maxWidth: 720, width: "100%", alignSelf: "center" },
    title: { color: colors.textPrimary, fontSize: 24, fontWeight: "800", textAlign: isArabic ? "right" : "left" },
    subtitle: { color: colors.textSecondary, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
    allowanceCard: { padding: 18, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, gap: 8 },
    allowanceRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 14 },
    allowanceNumber: { color: colors.textPrimary, fontSize: 40, fontWeight: "900" },
    allowanceCopy: { flex: 1, alignItems: isArabic ? "flex-end" : "flex-start" },
    allowanceLabel: { color: colors.textPrimary, fontSize: 16, fontWeight: "700" },
    allowanceHint: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    unseen: { color: colors.primary, fontSize: 12, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
    primaryButton: { minHeight: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.textPrimary },
    primaryButtonText: { color: colors.background, fontWeight: "700", fontSize: 15 },
    buttonDisabled: { opacity: 0.65 },
    linkCard: { padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, gap: 8 },
    linkLabel: { color: colors.textSecondary, fontSize: 12, textAlign: isArabic ? "right" : "left" },
    linkValue: { color: colors.textPrimary, fontSize: 13, textAlign: isArabic ? "right" : "left" },
    secondaryButton: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, alignSelf: isArabic ? "flex-end" : "flex-start" },
    secondaryButtonText: { color: colors.primary, fontWeight: "700", fontSize: 13 },
    error: { color: colors.error, textAlign: isArabic ? "right" : "left" },
    loading: { paddingVertical: 24, alignItems: "center" },
    section: { color: colors.textPrimary, fontSize: 15, fontWeight: "800", marginTop: 10, textAlign: isArabic ? "right" : "left" },
    empty: { color: colors.textMuted, fontSize: 13, textAlign: isArabic ? "right" : "left" },
    listCard: { borderRadius: 14, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface, overflow: "hidden" },
    row: { alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
    avatar: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
    rowCopy: { flex: 1 },
    rowName: { color: colors.textPrimary, fontSize: 14, fontWeight: "700" },
    rowMeta: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    joinedTag: { color: colors.primary, fontSize: 12, fontWeight: "700" },
    copyTag: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
    backButton: { marginTop: 18, alignItems: "center", paddingVertical: 12 },
    backButtonText: { color: colors.textSecondary, fontWeight: "700" },
  });
}
