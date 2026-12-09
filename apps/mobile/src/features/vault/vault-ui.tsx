import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { PremiumText as Text } from "../../components/ui/PremiumText";
import { AppLogo } from "../../components/ui/AppLogo";
import { useSulyTheme } from "../../theme/ThemeProvider";
import type { ThemePalette } from "../../theme/colors";
import { useAppLocale } from "../../theme/LocaleProvider";
import { useToast } from "../../components/ui/Toast";

/**
 * The vault screens' shared pieces: the header with the brand mark, the search field,
 * section cards, chips and the copy control. Only presentation lives here - the screens
 * own every call to the service.
 */

export function useVaultKit() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const align = (isArabic ? "right" : "left") as "right" | "left";
  // A logical row: `direction` decides which edge the first child starts from, so the same
  // style reads right-to-left in Arabic and left-to-right in English on web and on device.
  const rowStyle = useMemo(
    () => ({ flexDirection: "row" as const, direction: (isArabic ? "rtl" : "ltr") as "rtl" | "ltr" }),
    [isArabic],
  );
  const styles = useMemo(() => createKit(colors, isArabic), [colors, isArabic]);
  return { colors, isArabic, align, rowStyle, styles };
}

export type VaultKit = ReturnType<typeof useVaultKit>;

export function VaultHeader({ title, subtitle, actionLabel, onAction, compact = false }: {
  title: string;
  subtitle: string;
  actionLabel?: string;
  onAction?: () => void;
  compact?: boolean;
}) {
  const { colors, align, rowStyle, styles } = useVaultKit();
  const pill = actionLabel && onAction ? (
    <Pressable
      onPress={onAction}
      accessibilityRole="button"
      accessibilityLabel={actionLabel}
      style={({ pressed }) => [styles.accountPill, { ...rowStyle, borderColor: colors.divider, backgroundColor: pressed ? colors.surfaceElevated : "transparent" }]}
    >
      <Ionicons name="person-circle-outline" size={17} color={colors.textPrimary} />
      <Text style={[styles.accountPillText, { color: colors.textPrimary }]}>{actionLabel}</Text>
    </Pressable>
  ) : null;

  if (compact) {
    return (
      <View style={styles.headerCompact}>
        <View style={[styles.headerCompactTop, rowStyle]}>
          <AppLogo size={40} />
          {pill}
        </View>
        <Text style={[styles.headerTitle, { color: colors.textPrimary, textAlign: align }]}>{title}</Text>
        <Text style={[styles.headerSubtitle, { color: colors.textSecondary, textAlign: align }]}>{subtitle}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.header, rowStyle]}>
      <AppLogo size={46} />
      <View style={styles.headerText}>
        <Text style={[styles.headerTitle, { color: colors.textPrimary, textAlign: align }]}>{title}</Text>
        <Text style={[styles.headerSubtitle, { color: colors.textSecondary, textAlign: align }]}>{subtitle}</Text>
      </View>
      {pill}
    </View>
  );
}

export function StatTile({ value, label, icon }: { value: string; label: string; icon: keyof typeof Ionicons.glyphMap }) {
  const { colors, align, rowStyle, styles } = useVaultKit();
  return (
    <View style={[styles.statTile, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
      <View style={[styles.statValueRow, { ...rowStyle }]}>
        <Ionicons name={icon} size={14} color={colors.textMuted} />
        <Text style={[styles.statValue, { color: colors.textPrimary }]}>{value}</Text>
      </View>
      <Text style={[styles.statLabel, { color: colors.textMuted, textAlign: align }]}>{label}</Text>
    </View>
  );
}

export function SearchField({ value, onChangeText, placeholder }: { value: string; onChangeText: (next: string) => void; placeholder: string }) {
  const { colors, align, rowStyle, styles } = useVaultKit();
  return (
    <View style={[styles.search, { ...rowStyle, backgroundColor: colors.inputBackground, borderColor: colors.inputBorder }]}>
      <Ionicons name="search-outline" size={18} color={colors.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={placeholder}
        style={[styles.searchInput, { color: colors.textPrimary, textAlign: align }]}
      />
      {value.length > 0 ? (
        <Pressable onPress={() => onChangeText("")} accessibilityRole="button" accessibilityLabel="مسح البحث" hitSlop={8}>
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function SectionCard({ icon, title, count, action, children, style }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  count?: number;
  action?: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; active?: boolean };
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, align, rowStyle, styles } = useVaultKit();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.divider }, style]}>
      <View style={[styles.cardHeader, { ...rowStyle }]}>
        <View style={[styles.cardTitleGroup, { ...rowStyle }]}>
          <Ionicons name={icon} size={17} color={colors.textSecondary} />
          <Text style={[styles.cardTitle, { color: colors.textPrimary, textAlign: align }]}>{title}</Text>
          {typeof count === "number" ? (
            <View style={[styles.countBadge, { backgroundColor: colors.surfaceElevated }]}>
              <Text style={[styles.countBadgeText, { color: colors.textSecondary }]}>{count}</Text>
            </View>
          ) : null}
        </View>
        {action ? (
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={({ pressed }) => [
              styles.cardAction,
              {
                ...rowStyle,
                borderColor: action.active ? colors.primary : colors.divider,
                backgroundColor: pressed ? colors.surfaceElevated : action.active ? colors.primary : "transparent",
              },
            ]}
          >
            <Ionicons name={action.icon} size={15} color={action.active ? colors.onPrimary : colors.textPrimary} />
            <Text style={[styles.cardActionText, { color: action.active ? colors.onPrimary : colors.textPrimary }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function Chip({ label, icon, mono, tone = "muted" }: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  mono?: boolean;
  tone?: "muted" | "strong" | "pending";
}) {
  const { colors, rowStyle, styles } = useVaultKit();
  const background = tone === "pending" ? colors.primary : tone === "strong" ? colors.surfaceElevated : "transparent";
  const foreground = tone === "pending" ? colors.onPrimary : tone === "strong" ? colors.textPrimary : colors.textMuted;
  const border = tone === "muted" ? colors.divider : "transparent";
  return (
    <View style={[styles.chip, { ...rowStyle, backgroundColor: background, borderColor: border }]}>
      {icon ? <Ionicons name={icon} size={12} color={foreground} /> : null}
      <Text style={[styles.chipText, mono && styles.chipTextMono, { color: foreground }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export function IconButton({ icon, onPress, accessibilityLabel, tone = "default", disabled }: {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  accessibilityLabel: string;
  tone?: "default" | "danger" | "accent";
  disabled?: boolean;
}) {
  const { colors, styles } = useVaultKit();
  const color = tone === "danger" ? colors.textSecondary : tone === "accent" ? colors.textPrimary : colors.textSecondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      style={({ pressed }) => [styles.iconButton, { borderColor: colors.divider, backgroundColor: pressed ? colors.surfaceElevated : "transparent", opacity: disabled ? 0.45 : 1 }]}
    >
      <Ionicons name={icon} size={17} color={color} />
    </Pressable>
  );
}

/** Copy a link, and say so on the control itself, not only in a toast. */
export function CopyControl({ value, label = "نسخ الرابط", compact }: { value: string; label?: string; compact?: boolean }) {
  const { colors, rowStyle, styles } = useVaultKit();
  const { show } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = useCallback(async () => {
    await Clipboard.setStringAsync(value);
    setCopied(true);
    show("الرابط في الكليبورد.", "success");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2200);
  }, [show, value]);

  return (
    <Pressable
      onPress={() => void copy()}
      accessibilityRole="button"
      accessibilityLabel={copied ? "اتنسخ" : label}
      style={({ pressed }) => [
        compact ? styles.copyCompact : styles.copyButton,
        { ...rowStyle, borderColor: colors.divider, backgroundColor: pressed ? colors.surfaceElevated : "transparent" },
      ]}
    >
      <Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color={colors.textPrimary} />
      <Text style={[styles.copyText, { color: colors.textPrimary }]}>{copied ? "اتنسخ" : label}</Text>
    </Pressable>
  );
}

export function Meter({ used, max }: { used: number; max: number }) {
  const { colors } = useVaultKit();
  const ratio = max > 0 ? Math.min(1, Math.max(0, used / max)) : 0;
  return (
    <View style={[stylesKit.meterTrack, { backgroundColor: colors.surfaceElevated }]}>
      <View style={[stylesKit.meterFill, { backgroundColor: colors.textSecondary, width: `${Math.round(ratio * 100)}%` }]} />
    </View>
  );
}

export function EmptyState({ icon, title, body, actionLabel, onAction }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors, align, rowStyle, styles } = useVaultKit();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.surfaceElevated }]}>
        <Ionicons name={icon} size={22} color={colors.textSecondary} />
      </View>
      <Text style={[styles.emptyTitle, { color: colors.textPrimary, textAlign: "center" }]}>{title}</Text>
      <Text style={[styles.emptyBody, { color: colors.textMuted, textAlign: "center" }]}>{body}</Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({ pressed }) => [styles.secondaryButton, { ...rowStyle, borderColor: colors.divider, backgroundColor: pressed ? colors.surfaceElevated : "transparent" }]}
        >
          <Ionicons name="add" size={16} color={colors.textPrimary} />
          <Text style={[styles.secondaryButtonText, { color: colors.textPrimary, textAlign: align }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function PrimaryButton({ label, onPress, loading, disabled }: { label: string; onPress: () => void; loading?: boolean; disabled?: boolean }) {
  const { colors, rowStyle, styles } = useVaultKit();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.primaryButton, { ...rowStyle, backgroundColor: colors.primary, opacity: disabled || loading ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>{loading ? "لحظة…" : label}</Text>
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress, icon, disabled }: { label: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; disabled?: boolean }) {
  const { colors, rowStyle, styles } = useVaultKit();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.secondaryButton, { ...rowStyle, borderColor: colors.divider, backgroundColor: pressed ? colors.surfaceElevated : "transparent", opacity: disabled ? 0.45 : 1 }]}
    >
      {icon ? <Ionicons name={icon} size={15} color={colors.textPrimary} /> : null}
      <Text style={[styles.secondaryButtonText, { color: colors.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

export function FieldLabel({ children }: { children: string }) {
  const { colors, align, styles } = useVaultKit();
  return <Text style={[styles.fieldLabel, { color: colors.textSecondary, textAlign: align }]}>{children}</Text>;
}

export function VaultInput({ value, onChangeText, placeholder, secure, mono }: {
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  secure?: boolean;
  mono?: boolean;
}) {
  const { colors, align, styles } = useVaultKit();
  const props: TextInputProps = {
    value,
    onChangeText,
    placeholder,
    placeholderTextColor: colors.textMuted,
    secureTextEntry: secure,
    autoCapitalize: "none",
    autoCorrect: false,
    accessibilityLabel: placeholder,
  };
  return (
    <TextInput
      {...props}
      style={[styles.input, mono && styles.inputMono, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder, color: colors.textPrimary, textAlign: align }]}
    />
  );
}

export function Hint({ children }: { children: string }) {
  const { colors, align, styles } = useVaultKit();
  return <Text style={[styles.hint, { color: colors.textMuted, textAlign: align }]}>{children}</Text>;
}

const stylesKit = StyleSheet.create({
  meterTrack: { height: 4, borderRadius: 999, overflow: "hidden", width: "100%" },
  meterFill: { height: 4, borderRadius: 999 },
});

function createKit(colors: ThemePalette, isArabic: boolean) {
  const align = isArabic ? "right" as const : "left" as const;
  return StyleSheet.create({
    header: { alignItems: "center", gap: 14, paddingBottom: 4 },
    headerCompact: { gap: 8, paddingBottom: 2 },
    headerCompactTop: { alignItems: "center", justifyContent: "space-between", paddingBottom: 4 },
    headerText: { flex: 1, gap: 4, minWidth: 0 },
    headerTitle: { fontSize: 24, fontWeight: "800", letterSpacing: -0.2, lineHeight: 34 },
    headerSubtitle: { fontSize: 12.5, lineHeight: 19 },
    accountPill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
    accountPillText: { fontSize: 12, fontWeight: "700" },

    statTile: { flex: 1, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, gap: 3 },
    statValueRow: { alignItems: "center", gap: 7 },
    statValue: { fontSize: 20, fontWeight: "800" },
    statLabel: { fontSize: 11, fontWeight: "600" },

    search: { alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44 },
    searchInput: { flex: 1, fontSize: 14, paddingVertical: 10, minWidth: 0 },

    card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 12 },
    cardHeader: { alignItems: "center", justifyContent: "space-between", gap: 10 },
    cardTitleGroup: { alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
    cardTitle: { fontSize: 15.5, fontWeight: "800" },
    countBadge: { minWidth: 22, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, alignItems: "center", justifyContent: "center" },
    countBadgeText: { fontSize: 11, fontWeight: "800" },
    cardAction: { alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 7 },
    cardActionText: { fontSize: 12, fontWeight: "700" },

    chip: { alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, maxWidth: 220 },
    chipText: { fontSize: 11, fontWeight: "700" },
    chipTextMono: { fontFamily: "monospace", fontWeight: "400" },

    iconButton: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },

    copyButton: { alignSelf: "flex-start", alignItems: "center", gap: 7, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    copyCompact: { alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 6 },
    copyText: { fontSize: 12, fontWeight: "700" },

    empty: { alignItems: "center", gap: 8, paddingVertical: 22, paddingHorizontal: 10 },
    emptyIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", marginBottom: 2 },
    emptyTitle: { fontSize: 14.5, fontWeight: "800" },
    emptyBody: { fontSize: 12, lineHeight: 19, maxWidth: 380 },

    primaryButton: { alignItems: "center", justifyContent: "center", borderRadius: 12, minHeight: 44, paddingHorizontal: 16 },
    primaryButtonText: { fontSize: 14, fontWeight: "800" },
    secondaryButton: { alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderRadius: 11, minHeight: 40, paddingHorizontal: 14 },
    secondaryButtonText: { fontSize: 12.5, fontWeight: "700" },

    fieldLabel: { fontSize: 11.5, fontWeight: "700" },
    input: { borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14 },
    inputMono: { fontFamily: "monospace", fontSize: 12.5 },
    hint: { fontSize: 11.5, lineHeight: 18 },

    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 14 },
    shell: { width: "100%", maxWidth: 1120, alignSelf: "center", gap: 14 },
    textAlign: { textAlign: align },
  });
}
