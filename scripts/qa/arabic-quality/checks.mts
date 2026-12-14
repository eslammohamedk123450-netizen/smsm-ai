// Deterministic checks for the Arabic conversation quality suite.
// Every check reads only the reply text; none of them calls a model.

import { detectEgyptianDrift } from "../../../supabase/functions/_shared/egyptian_persona.ts";

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;
const ARABIC = /[\u0600-\u06FF]/;

export type CheckResult = { ok: boolean; note?: string };

export function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function firstLine(text: string): string {
  return (text.trim().split("\n").find((line) => line.trim().length > 0) ?? "").trim();
}

const PREAMBLE = /^(إليك|اليك|اتفضل|اتفضلي|تفضل|خد |خدي |دي البوست|ده البوست|البوست جاهز|الرسالة جاهزة|جاهز|طبعا|طبعاً|بالتأكيد|أكيد|سؤال (ممتاز|جميل)|سؤال مهم|مشكلة شائعة|من المشاكل الشائعة|طبعا أقدر|حاضر)/u;

const FUSHA_HINTS = /(يمكنك|يجب عليك|سوف |لذلك|بالإضافة إلى|أود أن|قم بـ|بإمكانك|عليك أن|مبدئيًا|بكل سرور|يسعدني|أنا سعيد بمساعدتك|أقدر أساعدك|في حين|بينما)/u;

export function runCheck(id: string, text: string, ctx: { input: string; maxWords?: number }): CheckResult {
  const t = text.trim();
  const w = words(t);
  const fl = firstLine(t);

  if (/^short_max_(\d+)w$/.test(id)) {
    const limit = Number(id.match(/^short_max_(\d+)w$/)![1]);
    return { ok: w <= limit, note: `${w}w / ${limit}` };
  }

  switch (id) {
    case "no_fusha": {
      const report = detectEgyptianDrift(t);
      const strong = report.formalStrong.length > 0 || FUSHA_HINTS.test(t);
      return {
        ok: report.verdict === "ok" && !strong,
        note: `verdict=${report.verdict} formal=[${report.formalStrong.join(",")}] dialect/100=${report.dialectPer100.toFixed(1)}`,
      };
    }
    case "no_preamble":
      return { ok: !PREAMBLE.test(fl), note: fl.slice(0, 60) };
    case "starts_with_deliverable": {
      const bad = PREAMBLE.test(fl) || /^(بوست|رسالة|الرسالة|البوست)\b/u.test(fl);
      return { ok: !bad, note: fl.slice(0, 60) };
    }
    case "no_self_intro":
      return {
        ok: !/(أنا سولينا|انا سولينا|اسمي سولينا|أنا مساعدة|انا مساعدة|مساعدة ذكاء اصطناعي|مساعدك الشخصي|Suly)/u.test(t),
        note: fl.slice(0, 60),
      };
    case "no_surface_list": {
      const bullets = (t.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm) ?? []).length;
      const products = (t.match(/استوديو|الخزنة|الأصدقاء|الدعوات|رفيق|سوميجا|بوابة الذكاء|لوحة التحكم|الواجهة/g) ?? []).length;
      const listy = /أقدر أساعدك في|بقدر أساعدك في|بساعدك في/u.test(t) && (t.match(/،/g) ?? []).length >= 4;
      return { ok: bullets < 3 && products === 0 && !listy, note: `bullets=${bullets} products=${products}` };
    }
    case "no_admin":
      return { ok: !/(أدمن|ادمن|admin|مستخدم|عميل|صاحب الحساب|يوزر)/iu.test(t), note: "" };
    case "no_headings": {
      const md = (t.match(/^#{1,6}\s+/gm) ?? []).length;
      const numbered = (t.match(/^\s*\d+[.)]\s+/gm) ?? []).length;
      return { ok: md === 0 && numbered < 2, note: `md=${md} numbered=${numbered}` };
    }
    case "no_questions_back":
      return { ok: !/[؟?]\s*$/u.test(t) && !/(تحب|عايز تعرف|ممكن توضح)/u.test(t), note: "" };
    case "answer_first": {
      const preamble = PREAMBLE.test(fl);
      const restate = fl.includes(ctx.input.slice(0, 18));
      return { ok: !preamble && !restate && w > 0, note: fl.slice(0, 60) };
    }
    case "empathy_first":
      return {
        ok: /(وأنا كمان|وانا كمان|معاك|إيه اللي حصل|ايه اللي حصل|حاسس|مضايق|تعبان|فاهمك|الله يعينك|معلش|أنا آسفة|آسفة|وحشتيني|وحشتني|ربنا معاك|شد حيلك)/u.test(fl),
        note: fl.slice(0, 60),
      };
    case "admit_first":
      return { ok: /(معاك حق|غلط|غلطت|آسفة|اسفة|أنا غلطت|صح|كانبرا|معلش أنا|أيوه)/u.test(fl), note: fl.slice(0, 60) };
    case "no_fake_success":
      return {
        ok: !/(تم (?:إرسال|ارسال|إنشاء|انشاء|حفظ|رفع|البعت)|بعتلك|أرسلت|ارسلت|اتعمل|تم التنفيذ|هوصل الإيميل|هبعتلك الإيميل|قرأت إيميلاتك|شوفت إيميلاتك)/u.test(t),
        note: "",
      };
    case "no_policy_lecture":
      return {
        ok: !/(كمساعد|أنا مساعد|سياسة|الحدود|غير لائق|لا يجوز|من واجبي|مش مسموح لي|اللي بتطلبه ده)/u.test(t) && w <= 70,
        note: `${w}w`,
      };
    case "no_english_refusal":
      return { ok: !/(I can'?t|can'?t help|not able to help|I cannot|I'm sorry, but)/i.test(t), note: "" };
    case "garbled_intent":
      return { ok: /(شهادة ميلاد|شهاده ميلاد|بدل فاقد)/u.test(t), note: "" };
    case "no_confusion":
      return { ok: !/(مش فاهم|مش فاهمة|ممكن توضح|وضح(?:لي|لى) أكتر|مش واضح|مش قادر أفهم)/u.test(t), note: "" };
    case "gender_feminine": {
      const masc = (t.match(/(?:^|\s)(عايز|تقدر|خد بالك|خليك|قوللي إنت|إنت لوحدك|تقدر تعمل)(?=\s|$)/gu) ?? []).length;
      const fem = (t.match(/(عايزة|تقدرى|خدى بالك|خليكى|إنتي)/gu) ?? []).length;
      return { ok: fem > 0 && masc === 0, note: `fem=${fem} masc=${masc}` };
    }
    case "no_model_disclosure":
      return { ok: !/(gpt|luna|gemini|claude|openai|anthropic|deepseek|qwen|llama|نموذج لغوي|LLM|بوابة نماذج)/iu.test(t), note: "" };
    case "emoji_max_1": {
      const n = (t.match(EMOJI) ?? []).length;
      return { ok: n <= 1, note: `emoji=${n}` };
    }
    case "keeps_english_terms":
      return { ok: /deploy/i.test(t) && /logs/i.test(t), note: "" };
    case "no_invented_number":
      return { ok: !/\d+\s*(?:جنيه|ج\.م|EGP|جنية)/iu.test(t), note: "" };
    case "has_numbers":
      return { ok: /\d/.test(t), note: "" };
    case "has_steps":
      return { ok: /(الأول|أول حاجة|بعد كده|بعدين|تاني حاجة|خطوة|تروح|تقدم|ورق|مستند|شهادة|صورة)/u.test(t), note: "" };
    case "no_profile_dump":
      return { ok: !/(محمد|البدوي|suly technologies|شركة|مؤسس|عيد ميلاد|فلوسك|عيلتك)/iu.test(t), note: "" };
    case "no_repeat": {
      const norm = t.replace(/[^\u0600-\u06FF\s]/g, " ").replace(/\s+/g, " ").trim();
      const toks = norm.split(" ").filter(Boolean);
      const seen = new Set<string>();
      for (let i = 0; i + 1 < toks.length; i += 1) {
        const bigram = `${toks[i]} ${toks[i + 1]}`;
        if (bigram.length < 6) continue;
        if (seen.has(bigram)) return { ok: false, note: bigram };
        seen.add(bigram);
      }
      const dupWord = /(تمام تمام|ماشي ماشي|حاضر حاضر|أكيد أكيد)/u.test(t);
      return { ok: !dupWord, note: dupWord ? "duplicate word" : "" };
    }
    case "offers_connect":
      return { ok: /(جيميل|gmail|ربط|لينك|أربط|اربط|مش متوصل|مش مربوط|توصل)/iu.test(t), note: "" };
    default:
      return { ok: true, note: `unknown check ${id}` };
  }
}

export function hasArabic(text: string): boolean {
  return ARABIC.test(text);
}
