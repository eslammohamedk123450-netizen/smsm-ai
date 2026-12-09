// Live proof for the Egypt grounding: real exchanges, real sources, real model.
//
// For each question it builds the prompt the router now builds (product prompt,
// the Egypt block fetched live for this turn, then the persona layer), calls the
// enabled model, and prints the exchange with the sources the block carried.
//
// Usage: GEMINI_API_KEY=... TAVILY_API_KEY=... npx tsx scripts/egypt-grounding-live-check.ts

import { readFileSync, writeFileSync } from "node:fs";
import { applyEgyptianPersona, detectEgyptianDrift } from "../supabase/functions/_shared/egyptian_persona.ts";
import { buildEgyptGrounding, detectEgyptIntent } from "../supabase/functions/_shared/egypt_grounding.ts";
import { buildSulyIdentityContext } from "../supabase/functions/_shared/identity_context.ts";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODEL = process.env.PERSONA_MODEL ?? "gemini-3.5-flash-lite";
const OUT = process.env.PERSONA_OUT ?? "/tmp/egypt-grounding-live.json";

const QUESTIONS = [
  "مواقيت الصلاة النهاردة في ميت غمر؟",
  "بكام كيلو اللحمة البلدى النهاردة في مصر؟",
  "ميت غمر تابعة لمحافظة إيه؟",
  "شو أخبارك؟ كيف فيني أعمل build للمشروع على السيرفر؟",
];

const geminiKey = process.env.GEMINI_API_KEY ?? readFileSync("/tmp/gemini.key", "utf8").trim();
const tavilyKey = process.env.TAVILY_API_KEY ?? readFileSync("/tmp/tavily.key", "utf8").trim();
const product = buildSulyIdentityContext(false, false, false).systemPrompt;

async function ask(messages: Array<{ role: string; content: string }>) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${geminiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.7, max_tokens: 1200 }),
  });
  if (!response.ok) return `ERROR ${response.status} ${(await response.text()).slice(0, 160)}`;
  const payload = await response.json();
  return payload?.choices?.[0]?.message?.content ?? "(empty)";
}

const rows: unknown[] = [];
for (const question of QUESTIONS) {
  const intent = detectEgyptIntent(question);
  const grounding = await buildEgyptGrounding({ text: question, tavilyKey });
  const system = [product, grounding?.block ?? ""].filter(Boolean).join("\n\n");
  const messages = applyEgyptianPersona([{ role: "system", content: system }, { role: "user", content: question }]);
  const answer = await ask(messages);
  const drift = detectEgyptianDrift(answer);
  rows.push({ question, intent, block: grounding?.block ?? null, sources: grounding?.sources ?? [], answer, drift });
  console.log(`\n===== ${question}`);
  console.log(`intent: ${JSON.stringify(intent)}`);
  console.log(`block: ${grounding ? grounding.block.replace(/\n/g, " | ") : "(none)"}`);
  console.log(`answer:\n${answer}`);
  console.log(`register: ${drift.verdict} dialect/100=${drift.dialectPer100.toFixed(1)}`);
}

writeFileSync(OUT, JSON.stringify(rows, null, 2));
console.log(`\nwrote ${OUT}`);
