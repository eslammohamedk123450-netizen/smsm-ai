import { MaterialCommunityIcons, FontAwesome } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";
import { useSulyTheme } from "../../theme/ThemeProvider";

/**
 * The real mark of a service, in its own brand colour, inside a small rounded tile.
 *
 * The glyphs come from the icon sets' own brand marks (MaterialCommunityIcons and FontAwesome),
 * not from anything drawn here, so Gmail reads as Gmail and GitHub as GitHub. The tile keeps them
 * the same visual weight as the rest of the list.
 */
export type BrandKey = "gmail" | "googlecalendar" | "googledrive" | "github" | "telegram" | "solina";

type BrandMark = {
  family: "mci" | "fa";
  glyph: string;
  color: string;
};

const BRANDS: Record<BrandKey, BrandMark> = {
  gmail: { family: "mci", glyph: "gmail", color: "#EA4335" },
  googlecalendar: { family: "mci", glyph: "calendar-month", color: "#4285F4" },
  googledrive: { family: "mci", glyph: "google-drive", color: "#0F9D58" },
  github: { family: "mci", glyph: "github", color: "#181717" },
  telegram: { family: "fa", glyph: "telegram", color: "#26A5E4" },
  solina: { family: "mci", glyph: "creation", color: "#2F6BFF" },
};

export function brandMark(key: string): BrandMark | null {
  return BRANDS[key as BrandKey] ?? null;
}

export function ServiceIcon({ brand, size = 22 }: { brand: string; size?: number }) {
  const { colors } = useSulyTheme();
  const mark = brandMark(brand);
  const tile = size + 12;
  return (
    <View style={[styles.tile, { width: tile, height: tile, borderRadius: tile * 0.3, borderColor: colors.divider, backgroundColor: colors.surface }]}>
      {mark ? (
        mark.family === "mci"
          ? <MaterialCommunityIcons name={mark.glyph as never} size={size} color={mark.color} />
          : <FontAwesome name={mark.glyph as never} size={size} color={mark.color} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth },
});
