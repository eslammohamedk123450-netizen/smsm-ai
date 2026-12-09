// The cost gate: one place that answers "may this skill run right now".
//
// The product launches free. A skill either bills flat (covered by a plan, or capped at no cost, so
// it can run in the free tier) or metered (every call spends a one-time provider credit). A metered
// skill in free mode is refused with a plain Arabic sentence, never with a generic error, and it is
// never dropped from the catalog: the person sees what the paid version adds.
//
// The metered list lives here in code as well as in `skill_billing_modes`, so the answer still holds
// when the database read fails. The database row can only ever make a skill stricter, never looser.

export type BillingMode = "flat" | "metered";
export type ProductMode = "free" | "paid";

/** Metered skills and the Arabic sentence the person hears when the product is free. */
export const METERED_SKILLS: Record<string, string> = {
  "reading.invoice_extract": "قراءة الفواتير بتستهلك خدمة مدفوعة لكل صورة، وبتفتح مع النسخة المدفوعة.",
  "reading.ocr": "قراءة النصوص من الصور بتستهلك خدمة مدفوعة لكل صورة، وبتفتح مع النسخة المدفوعة.",
  "montage.render": "تركيب الفيديو بيستهلك خدمة مدفوعة لكل عملية، وبيفتح مع النسخة المدفوعة.",
  "design.infographic": "توليد الإنفوجرافيك بيستهلك خدمة مدفوعة لكل صورة، وبيفتح مع النسخة المدفوعة.",
  "image.generate": "توليد الصور بيستهلك خدمة مدفوعة لكل صورة، وبيفتح مع النسخة المدفوعة.",
  "voice.text_to_speech": "الصوت بيتولّد بخدمة مدفوعة لكل حرف، وبيفتح مع النسخة المدفوعة.",
  "voice.transcribe": "تحويل الصوت لنص بيستهلك خدمة مدفوعة لكل دقيقة، وبيفتح مع النسخة المدفوعة.",
};

const DEFAULT_METERED_REASON = "الخدمة دي بتستهلك خدمة مدفوعة لكل استخدام، وبتفتح مع النسخة المدفوعة.";

export interface GateAnswer {
  allowed: boolean;
  billingMode: BillingMode;
  productMode: ProductMode;
  /** Null whenever `allowed` is true. */
  reasonAr: string | null;
}

export function billingModeFor(skillKey: string): BillingMode {
  return Object.prototype.hasOwnProperty.call(METERED_SKILLS, skillKey) ? "metered" : "flat";
}

/** Anything that is not exactly "paid" is free: a typo must not open a paid service. */
export function parseProductMode(value: unknown): ProductMode {
  return typeof value === "string" && value.trim().toLowerCase() === "paid" ? "paid" : "free";
}

export function decideSkillGate(productMode: ProductMode, skillKey: string, meteredReasonAr?: string | null): GateAnswer {
  const billingMode = billingModeFor(skillKey);
  if (billingMode === "metered" && productMode !== "paid") {
    return {
      allowed: false,
      billingMode,
      productMode,
      reasonAr: meteredReasonAr || METERED_SKILLS[skillKey] || DEFAULT_METERED_REASON,
    };
  }
  return { allowed: true, billingMode, productMode, reasonAr: null };
}

interface RpcCapable {
  rpc(name: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface SkillCostGate {
  productMode: ProductMode;
  answerFor(skillKey: string): GateAnswer;
  /** Only the skills that may not run, for the tool surface. */
  blocked(): string[];
}

const CACHE_MS = 60_000;
let cached: { productMode: ProductMode; at: number } | null = null;

/**
 * Reads the product mode once a minute. A failed read resolves to "free", which is the strict
 * answer: an unreachable database must never unlock a metered service.
 */
export async function loadSkillCostGate(supabase: RpcCapable, now: number = Date.now()): Promise<SkillCostGate> {
  let productMode: ProductMode = "free";
  if (cached && now - cached.at < CACHE_MS) {
    productMode = cached.productMode;
  } else {
    try {
      const { data, error } = await supabase.rpc("suly_product_mode");
      productMode = error ? "free" : parseProductMode(Array.isArray(data) ? data[0] : data);
      cached = { productMode, at: now };
    } catch {
      productMode = "free";
    }
  }
  return {
    productMode,
    answerFor: (skillKey: string) => decideSkillGate(productMode, skillKey),
    blocked: () => Object.keys(METERED_SKILLS).filter((key) => !decideSkillGate(productMode, key).allowed),
  };
}
