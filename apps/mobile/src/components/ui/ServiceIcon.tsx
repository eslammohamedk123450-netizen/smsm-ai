import { MaterialCommunityIcons, FontAwesome } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";
import { useSulyTheme } from "../../theme/ThemeProvider";

/**
 * The real mark of a service, in its own brand colour, inside a small rounded tile.
 *
 * The glyphs come from the icon sets' own marks (MaterialCommunityIcons and FontAwesome), not from
 * anything drawn here, so Gmail reads as Gmail and GitHub as GitHub. A service with no mark in
 * either set gets the glyph that says what it does (a search glass for a search API, a microphone
 * for speech-to-text, a key for anything else) in the service's own colour, so every row keeps the
 * same weight instead of leaving an empty tile.
 */
export type BrandKey = keyof typeof BRANDS;

type BrandMark = {
  family: "mci" | "fa";
  glyph: string;
  color: string;
};

const BRANDS = {
  gmail: { family: "mci", glyph: "gmail", color: "#EA4335" },
  googlecalendar: { family: "mci", glyph: "calendar-month", color: "#4285F4" },
  googledrive: { family: "mci", glyph: "google-drive", color: "#0F9D58" },
  github: { family: "mci", glyph: "github", color: "#181717" },
  telegram: { family: "fa", glyph: "telegram", color: "#26A5E4" },
  solina: { family: "mci", glyph: "creation", color: "#2F6BFF" },
  // Services a person can keep a key for in the vault. Marks where the icon set has one, the
  // service's own colour everywhere.
  gemini: { family: "mci", glyph: "google", color: "#4285F4" },
  openrouter: { family: "mci", glyph: "routes", color: "#6467F2" },
  groq: { family: "mci", glyph: "lightning-bolt", color: "#F55036" },
  elevenlabs: { family: "mci", glyph: "waveform", color: "#111111" },
  resend: { family: "mci", glyph: "email-outline", color: "#111111" },
  tavily: { family: "mci", glyph: "magnify", color: "#4C6EF5" },
  serper: { family: "mci", glyph: "magnify", color: "#4285F4" },
  exa: { family: "mci", glyph: "magnify", color: "#1B1B1B" },
  firecrawl: { family: "mci", glyph: "magnify", color: "#F97316" },
  deepgram: { family: "mci", glyph: "microphone", color: "#0F9D74" },
  assemblyai: { family: "mci", glyph: "microphone", color: "#2545D3" },
  gladia: { family: "mci", glyph: "microphone", color: "#5B5BD6" },
  speechmatics: { family: "mci", glyph: "microphone", color: "#2563EB" },
  pinecone: { family: "mci", glyph: "database", color: "#3B82F6" },
  voyage: { family: "mci", glyph: "compass", color: "#0F766E" },
  imagekit: { family: "mci", glyph: "image-outline", color: "#2F6BFF" },
  pixabay: { family: "mci", glyph: "image-outline", color: "#2EC66D" },
  openverse: { family: "mci", glyph: "image-outline", color: "#FF5C35" },
  uptimerobot: { family: "mci", glyph: "heart-pulse", color: "#0EA5E9" },
  betterstack: { family: "mci", glyph: "shield-check", color: "#0F172A" },
  tigris: { family: "mci", glyph: "cloud-outline", color: "#0EA5A4" },
  veryfi: { family: "mci", glyph: "receipt-text-outline", color: "#6D28D9" },
  supadata: { family: "mci", glyph: "youtube", color: "#FF0000" },
  rime: { family: "mci", glyph: "waveform", color: "#111827" },
  speechify: { family: "mci", glyph: "account-voice", color: "#0EA5E9" },
  agnes: { family: "mci", glyph: "robot-outline", color: "#8B5CF6" },
  anoman: { family: "mci", glyph: "robot-outline", color: "#64748B" },
  key: { family: "mci", glyph: "key-variant", color: "#6B7280" },
} as const satisfies Record<string, BrandMark>;

export function brandMark(key: string): BrandMark | null {
  return (BRANDS as Record<string, BrandMark>)[key] ?? null;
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
