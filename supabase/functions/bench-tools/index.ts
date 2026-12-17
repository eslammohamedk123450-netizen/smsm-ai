// Temporary bench: does the surface size decide whether the planner calls a write tool?
//
// Measured 17 Dec on the live site door: the planner was offered 199 tools including
// `gmail.send_message`, and answered "there is no send tool available in this step" without calling
// one. Two explanations fit that: a surface too large to read, or a tool the model cannot use
// whatever the surface. This bench holds everything else still and changes only the surface: the
// same message, the same model, the same persona, once with every name the router offered that turn
// and once with the gmail names alone. It writes nothing to anyone's conversation and calls no tool:
// it only records what the model decided.
//
// Deleted after the measurement.
import { MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";

const MESSAGE = "ابعت إيميل لـ ahmed@example.com أقول له إن الاجتماع اتأجل";
const PROVIDER = 8;
const MODEL = "deepseek-v4.1-flash:free";
const URL_BASE = "https://tokenharbor.ai/v1/chat/completions";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" };

type StepRow = { result?: { tools_offered?: string[] } };

/** The exact names the router offered on the turn this question came from. */
async function offeredNames(): Promise<string[]> {
  const response = await fetch(
    `${url}/rest/v1/agent_workspace_steps?select=result&step_key=eq.agent-loop-step-0&order=created_at.desc&limit=5`,
    { headers },
  );
  if (!response.ok) return [];
  const rows = (await response.json()) as StepRow[];
  for (const row of rows) {
    const names = row.result?.tools_offered;
    if (Array.isArray(names) && names.length > 0) return names;
  }
  return [];
}

async function key(): Promise<string> {
  const response = await fetch(`${url}/rest/v1/rpc/suly_service_get_active_provider_key`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_provider_id: PROVIDER, p_model_identifier: MODEL }),
  });
  if (!response.ok) return "";
  const rows = (await response.json()) as { api_key?: string }[];
  return rows[0]?.api_key ?? "";
}

/** A tool the model can name, with the shape the loop reads: a name, a sentence, an object schema. */
function tool(name: string) {
  return {
    type: "function" as const,
    function: {
      name,
      description: `${name}: a Solina skill. Call it when the request needs it.`,
      parameters: { type: "object", properties: {}, additionalProperties: true },
    },
  };
}

async function ask(apiKey: string, names: string[], label: string, sample: number, history: { role: string; content: string }[]) {
  const started = Date.now();
  try {
    const response = await fetch(URL_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: MINIMAL_CHAT_PERSONA },
          ...history,
          { role: "user", content: MESSAGE },
        ],
        tools: names.map(tool),
        tool_choice: "auto",
        temperature: 0,
        max_tokens: 512,
        stream: false,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    const ms = Date.now() - started;
    const body = await response.text();
    let calls: string[] = [];
    let text = "";
    try {
      const parsed = JSON.parse(body) as {
        choices?: { message?: { content?: string | null; tool_calls?: { function?: { name?: string } }[] } }[];
      };
      const message = parsed.choices?.[0]?.message;
      calls = (message?.tool_calls ?? []).map((call) => String(call.function?.name ?? ""));
      text = String(message?.content ?? "");
    } catch { /* the raw head below says what came back */ }
    return {
      label,
      sample,
      tools: names.length,
      status: response.status,
      ms,
      called: calls.length > 0,
      calls,
      text: text.slice(0, 300),
      head: text ? undefined : body.slice(0, 200),
    };
  } catch (error) {
    return { label, sample, tools: names.length, ms: Date.now() - started, called: false, calls: [] as string[], text: "", error: (error as Error).message };
  }
}

Deno.serve(async () => {
  const names = await offeredNames();
  const gmail = names.filter((name) => name.startsWith("gmail."));
  const apiKey = await key();
  if (!apiKey) {
    return new Response(JSON.stringify({ error: "no key for the bench model", offered: names.length }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  // One turn he actually had, and the same turn after a greeting. The surface is not the only thing
  // that can decide a tool call: what came before it in the conversation is the other candidate, and
  // only holding one of them still at a time says which.
  const greeting = [
    { role: "user", content: "ازيك" },
    { role: "assistant", content: "أهلاً! إزيك إنت؟ تحب أساعدك في إيه النهاردة؟" },
  ];
  const conditions = [
    { label: "alone-wide", names, history: [] as { role: string; content: string }[] },
    { label: "alone-gmail", names: gmail, history: [] as { role: string; content: string }[] },
    { label: "greeting-wide", names, history: greeting },
    { label: "greeting-gmail", names: gmail, history: greeting },
  ];
  const results = [];
  for (const condition of conditions) {
    for (let sample = 1; sample <= 2; sample++) {
      results.push(await ask(apiKey, condition.names, condition.label, sample, condition.history));
    }
  }
  return new Response(
    JSON.stringify({ message: MESSAGE, model: MODEL, offered: names.length, gmail: gmail.length, results }, null, 1),
    { headers: { "Content-Type": "application/json" } },
  );
});
