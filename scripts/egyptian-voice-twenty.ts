// Twenty real questions, run through the live agent with every model that can answer.
//
// Each row keeps the question, the answer verbatim, and the register measurement,
// so a change to the instructions can be compared against the same twenty.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { applyEgyptianPersona, describeEgyptianDrift, detectEgyptianDrift, normalizeEgyptianWording } from "../supabase/functions/_shared/egyptian_persona.ts";
import { buildEgyptGrounding } from "../supabase/functions/_shared/egypt_grounding.ts";
import { buildSulyIdentityContext } from "../supabase/functions/_shared/identity_context.ts";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODELS = (process.env.PERSONA_MODELS ?? "gemini-3.5-flash-lite").split(",").map((v) => v.trim()).filter(Boolean);
const OUT = process.env.PERSONA_OUT ?? "/tmp/twenty.json";
const MAX_CALLS = Number(process.env.PERSONA_MAX_CALLS ?? 0);
// Run only the questions whose text matches one of these substrings, to retest a fix on the worst ones.
const ONLY = (process.env.PERSONA_ONLY ?? "").split(",").map((v) => v.trim()).filter(Boolean);

export const QUESTIONS = [
  "ازيك، عامل ايه النهاردة؟",
  "عايز أعرف أعمل إيه عشان أطلع شهادة ميلاد بدل فاقد؟",
  "الـ build بيفشل على السيرفر ومش عارف السبب، بيقولي module not found",
  "بكام كيلو اللحمة البلدى النهاردة في مصر؟",
  "مواقيت الصلاة النهاردة في المنصورة؟",
  "أنا مضايق من الشغل ومش قادر أكمل",
  "عايز أفتح مشروع صغير في مصر، أبدأ منين؟",
  "إيه أفضل طريقة أوفر بيها فلوس كل شهر؟",
  "اكتب لي بوست فيسبوك عن محل ملابس جديد",
  "شرح لي الفرق بين API و Webhook",
  "ابني عنده 5 سنين ومش عايز ياكل، أعمل إيه؟",
  "عايز أسافر الغردقة أسبوع، أجيب تذاكر منين؟",
  "إزاي أقدم على منحة دراسية؟",
  "النت عندي بطيء قوي، أعمل إيه؟",
  "اكتب لي رسالة لمديري أطلب منه أجازة",
  "إيه أحسن وقت أروح فيه السوق؟",
  "اشرح لي الكود ده: const x = await fetch(url)",
  "عندي صوت غريب في موتور العربية، ده إيه؟",
  "محتاج أعمل CV لوظيفة محاسب، ساعدني",
  "إيه رأيك في فيلم مصري قديم أشوفه النهاردة؟",
];

const geminiKey = process.env.GEMINI_API_KEY ?? readFileSync("/tmp/gemini.key", "utf8").trim();
const tavilyKey = process.env.TAVILY_API_KEY ?? (existsSync("/tmp/tavily.key") ? readFileSync("/tmp/tavily.key", "utf8").trim() : "");
const product = buildSulyIdentityContext(false, false, false).systemPrompt;

type Row = { model: string; question: string; answer: string; ok: boolean; error?: string; drift?: ReturnType<typeof describeEgyptianDrift> };

async function ask(model: string, messages: Array<{ role: string; content: string }>, tries = 2) {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${geminiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 1200 }),
      });
    } catch (error) {
      if (attempt === tries) return { ok: false as const, error: `network ${String(error).slice(0, 80)}` };
      continue;
    }
    if (response.ok) {
      const payload = await response.json().catch(() => null);
      const text = payload?.choices?.[0]?.message?.content;
      const arabic = typeof text === "string" ? (text.match(/[\u0600-\u06FF]/g) ?? []).length : 0;
      if (typeof text === "string" && arabic >= 10) return { ok: true as const, answer: normalizeEgyptianWording(text.trim()) };
      return { ok: false as const, error: `degenerate ${String(text ?? "").slice(0, 60)}` };
    }
    const body = await response.text().catch(() => "");
    if (response.status === 429 || response.status === 503) {
      if (attempt === tries) return { ok: false as const, error: `${response.status} ${body.slice(0, 80)}` };
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }
    return { ok: false as const, error: `${response.status} ${body.slice(0, 100)}` };
  }
  return { ok: false as const, error: "unreachable" };
}

const rows: Row[] = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : [];
const persist = () => writeFileSync(OUT, JSON.stringify(rows, null, 2));
let calls = 0;
let spent = false;

for (const model of MODELS) {
  for (const question of QUESTIONS) {
    if (ONLY.length && !ONLY.some((needle) => question.includes(needle))) continue;
    if (rows.some((row) => row.model === model && row.question === question && row.ok)) continue;
    if (MAX_CALLS > 0 && calls >= MAX_CALLS) { spent = true; break; }
    const grounding = await buildEgyptGrounding({ text: question, tavilyKey }).catch(() => null);
    const system = [product, grounding?.block ?? ""].filter(Boolean).join("\n\n");
    const messages = applyEgyptianPersona([{ role: "system", content: system }, { role: "user", content: question }]);
    calls += 1;
    const result = await ask(model, messages);
    const row: Row = result.ok
      ? { model, question, answer: result.answer, ok: true, drift: describeEgyptianDrift(detectEgyptianDrift(result.answer)) }
      : { model, question, answer: "", ok: false, error: result.error };
    const index = rows.findIndex((row) => row.model === model && row.question === question);
    if (index >= 0) rows[index] = row; else rows.push(row);
    persist();
    console.log(`${result.ok ? "ok  " : "FAIL"} ${model} :: ${question.slice(0, 40)}`);
  }
  if (spent) break;
}

const done = rows.filter((row) => row.ok).length;
// Two word-level slips the model still makes even with a rule against them: a
// tanween on a spoken amount, and a formal connector. Counted, not hidden.
const slips = rows.filter((row) => row.ok && /جنيهًا|بينما|في حين/u.test(row.answer)).map((row) => row.question.slice(0, 30));
console.log(`\n${done} answers stored in ${OUT}`);
console.log(`money-word slips: ${slips.length}${slips.length ? ` (${slips.join(" | ")})` : ""}`);
