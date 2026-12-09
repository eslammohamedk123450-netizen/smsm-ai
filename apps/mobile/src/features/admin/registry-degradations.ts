export type RegistrySection = "prices" | "media_prices" | "overview";

const LABELS: Record<RegistrySection, { ar: string; en: string }> = {
  prices: { ar: "أسعار نماذج النص", en: "text model prices" },
  media_prices: { ar: "أسعار نماذج الوسائط", en: "media model prices" },
  overview: { ar: "ملخص حالة النماذج", en: "model status overview" },
};

/**
 * The registry can render without its price and status panels. When one of those
 * reads fails the screen keeps the registry and says which panel is missing,
 * instead of showing an empty panel that looks like real data.
 */
export function describeRegistryDegradations(failed: RegistrySection[], isArabic: boolean): string | null {
  const unique = [...new Set(failed)];
  if (unique.length === 0) return null;
  const names = unique.map((section) => LABELS[section][isArabic ? "ar" : "en"]);
  return isArabic
    ? `باقي السجل متاح، لكن ${names.join(" و")} لم تُقرأ من الخادم، فلا تعتبرها فارغة.`
    : `The rest of the registry is available, but ${names.join(" and ")} could not be read from the server, so do not read them as empty.`;
}
