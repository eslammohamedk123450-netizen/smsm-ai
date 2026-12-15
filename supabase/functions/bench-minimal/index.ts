// Temporary bench: five real turns per model on the direct path, same persona, same history.
// Deleted after the measurement. Writes nothing to anyone's conversation.
import { MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";

const MESSAGE = "ازيك";
const CANDIDATES = [
  { provider: 8, model: "deepseek-v4-flash:free", url: "https://tokenharbor.ai/v1/chat/completions" },
  { provider: 9, model: "gpt-6-luna", url: "https://gateai.online/api/v1/chat/completions" },
];

const url = Deno.env.get("SUPABASE_URL") ?? "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" };

async function history(): Promise<{ role: string; content: string }[]> {
  const response = await fetch(
    `${url}/rest/v1/suly_messages?select=role,content&order=created_at.desc&limit=12`,
    { headers },
  );
  if (!response.ok) return [];
  const rows = (await response.json()) as { role: string; content: string }[];
  return rows.reverse().map((row) => ({ role: row.role, content: row.content }));
}

async function key(provider: number, model: string): Promise<string> {
  const response = await fetch(`${url}/rest/v1/rpc/suly_service_get_active_provider_key`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_provider_id: provider, p_model_identifier: model }),
  });
  if (!response.ok) return "";
  const rows = (await response.json()) as { api_key?: string }[];
  return rows[0]?.api_key ?? "";
}

Deno.serve(async () => {
  const hist = await history();
  const out: Record<string, unknown>[] = [];
  await Promise.all(CANDIDATES.map(async (candidate) => {
    const apiKey = await key(candidate.provider, candidate.model);
    if (!apiKey) {
      out.push({ model: candidate.model, error: "no key" });
      return;
    }
    for (let i = 0; i < 5; i++) {
      const started = Date.now();
      try {
        const response = await fetch(candidate.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: candidate.model,
            messages: [
              { role: "system", content: MINIMAL_CHAT_PERSONA },
              ...hist,
              { role: "user", content: MESSAGE },
            ],
            temperature: 0.7,
            max_tokens: 2048,
            stream: false,
          }),
          signal: AbortSignal.timeout(90_000),
        });
        const ms = Date.now() - started;
        const body = await response.text();
        let text = "";
        try {
          text = (JSON.parse(body) as { choices?: { message?: { content?: string } }[] })
            .choices?.[0]?.message?.content ?? "";
        } catch { /* keep the raw head below */ }
        out.push({
          model: candidate.model,
          i,
          status: response.status,
          ms,
          text: text.slice(0, 120),
          head: text ? undefined : body.slice(0, 160),
        });
      } catch (error) {
        out.push({ model: candidate.model, i, ms: Date.now() - started, error: (error as Error).message });
      }
    }
  }));
  return new Response(JSON.stringify({ history_len: hist.length, results: out }, null, 1), {
    headers: { "Content-Type": "application/json" },
  });
});
