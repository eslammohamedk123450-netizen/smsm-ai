/**
 * The product's own model path, for team members.
 *
 * A team member does not get its own provider, its own key or its own routing:
 * it calls the same OpenAI-compatible chat endpoint the router calls, with the
 * model row and the provider key the router would use. This module is only the
 * transport. Choosing the model, holding the key and metering the call stay
 * where they already live, so a team adds agents without adding a second way to
 * reach a provider.
 */

export type ChatTurn = { role: "system" | "user" | "assistant"; content: string };

export type ModelTarget = {
  /** `model_identifier` from the model row, exactly what the router would send. */
  model: string;
  /** The provider's `base_url`; the chat path is appended here. */
  baseUrl: string;
  apiKey: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
};

export type ModelReply = {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

/** One call. Injected everywhere, so a test never needs a network or a key. */
export type ModelCall = (
  turns: ChatTurn[],
  options?: { maxTokens?: number; temperature?: number },
) => Promise<ModelReply>;

/** True when trying the same call again could plausibly work. */
export function isRetryable(error: unknown): boolean {
  const candidate = error as { retryable?: boolean; name?: string };
  return candidate?.retryable === true || candidate?.name === "AbortError";
}

export function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/chat/completions`;
}

export async function callModel(
  target: ModelTarget,
  turns: ChatTurn[],
  fetchImpl: typeof fetch = fetch,
): Promise<ModelReply> {
  if (!target.apiKey) throw new Error("مفيش مفتاح للموديل ده");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), target.timeoutMs ?? 60_000);
  try {
    const response = await fetchImpl(chatEndpoint(target.baseUrl), {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${target.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: target.model,
        messages: turns,
        temperature: target.temperature ?? 0.6,
        max_tokens: target.maxTokens ?? 900,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
      const error = new Error(`الرد رجع بخطأ ${response.status}${body ? `: ${body}` : ""}`) as Error & {
        retryable?: boolean;
      };
      // The provider saying "too many requests" or "I am down" is temporary and
      // worth one more try; a bad request is not.
      error.retryable = response.status === 429 || response.status >= 500;
      throw error;
    }

    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("الموديل رجع رد فاضي");

    const input = payload?.usage?.prompt_tokens;
    const output = payload?.usage?.completion_tokens;
    return {
      text: text.trim(),
      inputTokens: typeof input === "number" ? input : null,
      outputTokens: typeof output === "number" ? output : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Builds the callable for one target, so each member keeps its own budget line. */
export function modelCallFor(target: ModelTarget, fetchImpl: typeof fetch = fetch): ModelCall {
  return (turns, options) => callModel(
    {
      ...target,
      ...(options?.maxTokens ? { maxTokens: options.maxTokens } : {}),
      ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
    },
    turns,
    fetchImpl,
  );
}
