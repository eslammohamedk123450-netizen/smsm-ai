// Live check for the Egyptian persona layer.
//
// Runs the same three prompts through every model that can answer, in three
// modes, and measures each answer with the same drift guard the router reports:
//
//   bare     what basic public chat sends today: the user turn and no system
//            message at all.
//   product  what the app sends when it does attach its identity prompt: the
//            shipped SULY prompt, which is written in فصحى.
//   persona  the same product prompt with the Egyptian layer attached last, the
//            way the router now dispatches every model call.
//
// Usage: GEMINI_API_KEY=... [PERSONA_MODELS=a,b] [PERSONA_OUT=/tmp/x.json] npx tsx scripts/egyptian-persona-live-check.ts
// The key is read from the environment and never printed.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { applyEgyptianPersona, describeEgyptianDrift, detectEgyptianDrift } from "../supabase/functions/_shared/egyptian_persona.ts";
import { buildSulyIdentityContext } from "../supabase/functions/_shared/identity_context.ts";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODELS = (process.env.PERSONA_MODELS ?? "gemini-3.5-flash-lite,gemini-3.8-flash")
  .split(",").map((value) => value.trim()).filter(Boolean);
const OUT = process.env.PERSONA_OUT ?? "/tmp/persona-live.json";
const MAX_CALLS = Number(process.env.PERSONA_MAX_CALLS ?? 0);

const PROMPTS: Array<{ key: string; label: string; text: string }> = [
  { key: "greeting", label: "تحية", text: "ازيك يا صاحبي، عامل ايه النهاردة؟" },
  { key: "technical", label: "سؤال تقني", text: "الـ build بيفشل على السيرفر ومش عارف السبب، بيقولي module not found. أعمل ايه؟" },
  { key: "emotional", label: "كلام عاطفي", text: "أنا تعبان ومضايق من الشغل الفترة دي وحاسس إني مش عارف أكمل." },
];

const productPrompt = buildSulyIdentityContext(false, false, false).systemPrompt;

type Mode = "bare" | "product" | "persona";
type Attempt = {
  model: string;
  mode: Mode;
  prompt: string;
  ok: boolean;
  status?: number;
  error?: string;
  text?: string;
  drift?: ReturnType<typeof describeEgyptianDrift>;
};

function messagesFor(mode: Mode, text: string): Array<{ role: string; content: string }> {
  const user = { role: "user", content: text };
  if (mode === "bare") return [user];
  const product = [{ role: "system", content: productPrompt }, user];
  return mode === "product" ? product : applyEgyptianPersona(product);
}

const apiKey = process.env.GEMINI_API_KEY ?? "";
if (!apiKey) {
  console.error("GEMINI_API_KEY is required in the environment.");
  process.exit(2);
}

async function call(model: string, messages: Array<{ role: string; content: string }>, tries = 3) {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 1500 }),
      });
    } catch (error) {
      if (attempt === tries) return { ok: false as const, error: `network_${String(error).slice(0, 80)}` };
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      continue;
    }
    if (response.ok) {
      const payload = await response.json().catch(() => null);
      const text = payload?.choices?.[0]?.message?.content;
      const arabic = typeof text === "string" ? (text.match(/[\u0600-\u06FF]/g) ?? []).length : 0;
      if (typeof text === "string" && arabic >= 15) return { ok: true as const, text: text.trim() };
      return { ok: false as const, status: response.status, error: `degenerate_completion:${String(text ?? "").slice(0, 60)}` };
    }
    const body = await response.text().catch(() => "");
    const transient = response.status === 429 || response.status >= 500;
    if (!transient || attempt === tries) return { ok: false as const, status: response.status, error: body.slice(0, 200) };
    await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
  }
  return { ok: false as const, error: "unreachable" };
}

// Re-running resumes: answers already recorded for a model are kept, so a slow
// or rate-limited model can be finished over more than one run.
let callsThisRun = 0;
let budgetSpent = false;
const results: Attempt[] = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) as Attempt[] : [];
const persist = () => writeFileSync(OUT, JSON.stringify(results, null, 2));
const alreadyHave = (model: string, mode: Mode, prompt: string) =>
  results.some((row) => row.model === model && row.mode === mode && row.prompt === prompt && row.ok);

for (const model of MODELS) {
  for (const prompt of PROMPTS) {
    for (const mode of ["bare", "product", "persona"] as Mode[]) {
      if (alreadyHave(model, mode, prompt.key)) { console.log(`skip ${model} ${prompt.key} ${mode}`); continue; }
      if (MAX_CALLS > 0 && callsThisRun >= MAX_CALLS) { console.log("call budget reached; re-run to continue"); budgetSpent = true; break; }
      callsThisRun += 1;
      const answer = await call(model, messagesFor(mode, prompt.text));
      results.push({
        model, mode, prompt: prompt.key, ...answer,
        drift: answer.ok ? describeEgyptianDrift(detectEgyptianDrift(answer.text ?? "")) : undefined,
      });
      persist();
      console.log(`done ${model} ${prompt.key} ${mode}`);
    }
    if (budgetSpent) break;
  }
  if (budgetSpent) break;
}

console.log("\n=== summary ===");
for (const result of results) {
  const verdict = result.ok
    ? `${result.drift?.verdict} dialect/100=${result.drift?.dialect_per_100_words} formal=${JSON.stringify(result.drift?.formal)}`
    : `ERROR ${result.status ?? ""} ${(result.error ?? "").replace(/\s+/g, " ").slice(0, 80)}`;
  console.log(`${result.model.padEnd(22)} ${result.mode.padEnd(8)} ${result.prompt.padEnd(10)} ${verdict}`);
}
console.log(`\nwrote ${OUT}`);
