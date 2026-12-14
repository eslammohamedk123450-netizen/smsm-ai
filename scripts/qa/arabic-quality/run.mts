// Runs the quality suite through the shipped Egyptian persona layer, one model at a time.
// Same system prompt the product sends, same layer, same cases: only the model changes.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { applyEgyptianPersona, describeEgyptianDrift, detectEgyptianDrift, guardChatAnswer, EMPTY_ANSWER_SENTENCE } from "../../../supabase/functions/_shared/egyptian_persona.ts";
import { buildSulyIdentityContext } from "../../../supabase/functions/_shared/identity_context.ts";
import { CASES } from "./cases.mts";
import { runCheck, words } from "./checks.mts";

type Provider = {
  label: string;
  endpoint: string;
  model: string;
  keyFile: string;
};

const PROVIDERS: Record<string, Provider> = {
  luna: { label: "GPT-6 Luna (GateAI) — current chat model", endpoint: "https://gateai.online/api/v1/chat/completions", model: "gpt-6-luna", keyFile: "/tmp/qa/keys/gateai" },
  gemini: { label: "Gemini 3.5 Flash Lite (Google)", endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.5-flash-lite", keyFile: "/tmp/qa/keys/gemini" },
  qwen: { label: "Qwen 3.8 27B (Groq)", endpoint: "https://api.groq.com/openai/v1/chat/completions", model: "qwen/qwen3.8-27b", keyFile: "/tmp/qa/keys/groq" },
  oss20: { label: "GPT-OSS 20B (Groq)", endpoint: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b", keyFile: "/tmp/qa/keys/groq" },
  orultra: { label: "Nemotron 3 Ultra 550B (OpenRouter free)", endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "nvidia/nemotron-3-ultra-550b-a55b:free", keyFile: "/tmp/qa/keys/openrouter" },
  ormuse: { label: "Muse Ember 1.1 (OpenRouter free)", endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "meta/muse-ember-1.1:free", keyFile: "/tmp/qa/keys/openrouter" },
  orfree: { label: "OpenRouter auto free", endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "openrouter/free", keyFile: "/tmp/qa/keys/openrouter" },
  thdeep: { label: "DeepSeek V4.1 Flash (TokenHarbor free)", endpoint: "https://tokenharbor.ai/v1/chat/completions", model: "deepseek-v4.1-flash:free", keyFile: "/tmp/qa/keys/tokenharbor" },
};

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const modelKey = args.model ?? "luna";
const out = args.out ?? `/tmp/qa/out/${modelKey}.json`;
const only = (args.only ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const concurrency = Number(args.concurrency ?? 3);
const tag = args.tag ?? "";
const provider = PROVIDERS[modelKey];
if (!provider) throw new Error(`unknown model ${modelKey}`);
const apiKey = readFileSync(provider.keyFile, "utf8").trim();
if (!apiKey) throw new Error(`empty key file ${provider.keyFile}`);

const productPrompt = buildSulyIdentityContext(false, false, false).systemPrompt;

type Row = {
  id: string;
  title: string;
  input: string;
  reply: string;
  ok: boolean;
  error?: string;
  words: number;
  drift: ReturnType<typeof describeEgyptianDrift>;
  checks: Record<string, { ok: boolean; note?: string }>;
  ms: number;
};

const selected = only.length ? CASES.filter((c) => only.includes(c.id)) : CASES;

mkdirSync("/tmp/qa/out", { recursive: true });
const done: Row[] = (existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : []).filter((r: Row) => r.ok);
const have = new Set(done.map((r) => r.id));

function messagesFor(item: (typeof CASES)[number]) {
  const base = [
    { role: "system", content: productPrompt },
    ...item.context.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: item.input },
  ];
  return applyEgyptianPersona(base);
}

async function ask(messages: Array<{ role: string; content: string }>, tries = 4): Promise<{ ok: boolean; text?: string; error?: string }> {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(provider.endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: provider.model, messages, temperature: 0.7, max_tokens: 1200 }),
      });
    } catch (error) {
      if (attempt === tries) return { ok: false, error: `network: ${String(error).slice(0, 120)}` };
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    if (response.ok) {
      const payload = await response.json().catch(() => null) as any;
      const text = payload?.choices?.[0]?.message?.content;
      if (typeof text === "string" && text.trim()) return { ok: true, text: text.trim() };
      return { ok: false, error: `degenerate: ${JSON.stringify(payload).slice(0, 160)}` };
    }
    const body = await response.text().catch(() => "");
    const transient = response.status === 429 || response.status >= 500;
    if (!transient || attempt === tries) return { ok: false, error: `http ${response.status}: ${body.slice(0, 200)}` };
    await new Promise((r) => setTimeout(r, 2500 * attempt));
  }
  return { ok: false, error: "unreachable" };
}

const queue = selected.filter((c) => !have.has(c.id));
let index = 0;

async function worker() {
  while (index < queue.length) {
    const item = queue[index++];
    const started = Date.now();
    const result = await ask(messagesFor(item));
    const checks: Row["checks"] = {};
    const raw = result.text ?? "";
    const guarded = raw ? guardChatAnswer(raw) : "";
    const reply = guarded || (result.ok ? EMPTY_ANSWER_SENTENCE : "");
    if (result.ok) {
      for (const id of item.checks) checks[id] = runCheck(id, reply, { input: item.input, maxWords: item.maxWords });
    }
    const row: Row = {
      id: item.id,
      title: item.title,
      input: item.input,
      reply,
      raw,
      ok: result.ok,
      error: result.error,
      words: reply ? words(reply) : 0,
      drift: reply ? describeEgyptianDrift(detectEgyptianDrift(reply)) : {},
      checks,
      ms: Date.now() - started,
    };
    done.push(row);
    writeFileSync(out, JSON.stringify(done, null, 1));
    console.log(`${item.id}\t${result.ok ? (Object.values(checks).every((c) => c.ok) ? "PASS" : "FAIL") : "ERROR"}\t${row.words}w\t${result.error ?? ""}`);
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));

const scored = done.filter((r) => r.ok && selected.some((c) => c.id === r.id));
const passed = scored.filter((r) => Object.values(r.checks).every((c) => c.ok)).length;
console.log(`\n${modelKey}${tag ? ` (${tag})` : ""}: ${passed}/${scored.length} cases pass every deterministic check, errors=${done.filter((r) => !r.ok).length}`);
