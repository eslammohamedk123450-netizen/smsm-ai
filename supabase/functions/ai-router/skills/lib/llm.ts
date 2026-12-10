// One completion on this platform's own model pool, for the skills that need a short server-side
// call (summaries, extraction, CV writing). Keys come from the Vault through the same RPC the
// router uses; nothing is hard-coded and no provider is preferred over another.

import {
  applyEgyptianPersona,
  detectEgyptianDrift,
  EGYPTIAN_REPAIR_INSTRUCTION,
  EGYPTIAN_SCRIPT_REPAIR_INSTRUCTION,
  needsEgyptianRepair,
  normalizeEgyptianWording,
  tidyAssistantVoice,
} from "../../../_shared/egyptian_persona.ts";

export interface CompletionOptions {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  timeoutMs?: number;
}

function chatEndpoint(baseUrl: string): string | null {
  try {
    const url = new URL(String(baseUrl ?? "").trim());
    if (url.protocol !== "https:" && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(url.toString())) return null;
    let path = url.pathname.replace(/\/+$/, "");
    if (!/\/chat\/completions$/.test(path)) path = `${path}/chat/completions`;
    url.pathname = path;
    url.search = "";
    return url.toString();
  } catch {
    return null;
  }
}

export async function providerCompletion(supabase: any, options: CompletionOptions): Promise<string> {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 45_000, 5_000), 120_000);
  const { data: models, error } = await supabase
    .from("ai_models")
    .select("id,name,provider_id,model_identifier,enabled,priority,response_timeout_ms")
    .eq("enabled", true)
    .order("priority", { ascending: false })
    .limit(50);
  if (error) throw new Error("model_pool_unavailable");
  const rows = Array.isArray(models) ? models : [];
  if (rows.length === 0) throw new Error("model_pool_empty");

  const providerIds = [...new Set(rows.map((row: any) => Number(row.provider_id)).filter((id) => Number.isFinite(id)))];
  const { data: providers } = await supabase
    .from("ai_providers")
    .select("id,name,provider_type,base_url,enabled")
    .in("id", providerIds);
  const byId = new Map<number, any>((providers ?? []).map((p: any) => [Number(p.id), p]));

  let lastError = "no_eligible_provider";
  for (const row of rows) {
    const provider = byId.get(Number(row.provider_id));
    if (!provider || provider.enabled === false) continue;
    const endpoint = chatEndpoint(provider.base_url);
    if (!endpoint) continue;
    const key = await supabase.rpc("suly_service_get_provider_api_key", { p_provider_id: provider.id });
    if (key.error || typeof key.data !== "string" || key.data.length === 0) {
      lastError = "provider_key_unavailable";
      continue;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // Skill calls that write text the user reads go through the same persona
      // layer as the router; structured extraction (json) stays untouched.
      const body: Record<string, unknown> = {
        model: row.model_identifier,
        messages: options.json ? options.messages : applyEgyptianPersona(options.messages),
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 1200,
      };
      if (options.json) body.response_format = { type: "json_object" };
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key.data}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        lastError = `provider_http_${response.status}`;
        continue;
      }
      const payload = await response.json().catch(() => null);
      const text = payload?.choices?.[0]?.message?.content;
      if (typeof text === "string" && text.trim()) {
        const answer = text.trim();
        // A long answer that slid into فصحى gets one repair pass, and only the
        // repaired text is returned if it actually reads better. A short answer,
        // a JSON call, or a repair that does not improve anything costs nothing.
        if (!options.json && needsEgyptianRepair(answer)) {
          // A leak from another script is a different defect from a slide into
          // فصحى, so the repair asks for the right thing.
          const instruction = detectEgyptianDrift(answer).verdict === "script"
            ? EGYPTIAN_SCRIPT_REPAIR_INSTRUCTION
            : EGYPTIAN_REPAIR_INSTRUCTION;
          const repaired = await repairEgyptianAnswer(endpoint, key.data, body, answer, controller.signal, instruction);
          if (repaired) return tidyAssistantVoice(normalizeEgyptianWording(repaired), lastUserText(options.messages));
        }
        if (options.json) return answer;
        return tidyAssistantVoice(normalizeEgyptianWording(answer), lastUserText(options.messages));
      }
      lastError = "provider_empty_completion";
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 120) : "provider_call_failed";
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

/** The last thing the user said, for the checks that depend on the question. */
function lastUserText(messages: Array<{ role: string; content: unknown }>): string {
  const last = [...messages].reverse().find((message) => message.role === "user");
  return typeof last?.content === "string" ? last.content : "";
}

/**
 * Ask the same model to rewrite an answer that drifted into فصحى.
 *
 * One call, same model, same persona layer. The rewritten text is only accepted
 * when it passes the guard itself, so a repair that comes back worse (or that
 * comes back as a lecture about the repair) is dropped and the original stands.
 */
async function repairEgyptianAnswer(
  endpoint: string,
  apiKey: string,
  body: Record<string, unknown>,
  answer: string,
  signal: AbortSignal,
  instruction: string = EGYPTIAN_REPAIR_INSTRUCTION,
): Promise<string | null> {
  try {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        ...body,
        response_format: undefined,
        messages: [
          ...messages,
          { role: "assistant", content: answer },
          { role: "user", content: instruction },
        ],
      }),
      signal,
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return null;
    const candidate = text.trim();
    if (needsEgyptianRepair(candidate)) return null;
    // A repair that loses half the answer is not a repair.
    if (candidate.length < answer.length * 0.5) return null;
    return candidate;
  } catch {
    return null;
  }
}

/** Parse a JSON answer that may arrive inside a markdown fence. */
export function parseJsonAnswer<T>(raw: string): T | null {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
