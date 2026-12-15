// supabase/functions/ai-router/scripts/probe_tool_calling.ts
//
// One question, asked of each model in its own format: when this model is offered a real function
// definition, does it answer with a tool call?
//
// Why it exists. Nothing in this router has ever sent a tools array, so no model in the account has
// a recorded answer to that question, and the planner now depends on it. A guess about a provider is
// worth less than one line of output here.
//
// Run it where the router's credentials are (the deploy lane holds them):
//
//   PROBE_ENDPOINT=https://api.groq.com/openai/v1/chat/completions \
//   PROBE_KEY=... PROBE_MODELS=model-a,model-b \
//   deno run --allow-net --allow-env scripts/probe_tool_calling.ts
//
// It prints one line per model: TOOL_CALL, NO_CALL, or REFUSED with the provider's own words. A
// model that prints REFUSED is the one the fallback ladder skips; a model that prints NO_CALL is
// answering but not calling, which is a prompt problem, not a transport one.

const endpoint = Deno.env.get("PROBE_ENDPOINT") ?? "";
const key = Deno.env.get("PROBE_KEY") ?? "";
const models = (Deno.env.get("PROBE_MODELS") ?? "").split(",").map((model) => model.trim()).filter(Boolean);

if (!endpoint || !key || models.length === 0) {
  console.error("Set PROBE_ENDPOINT, PROBE_KEY and PROBE_MODELS (comma separated).");
  Deno.exit(2);
}

// The smallest honest tool: one required field, and a sentence that cannot be answered without it.
const TOOL = {
  type: "function",
  function: {
    name: "probe.write_note",
    description: "Write a note with a given body. Use it whenever the person asks for a note.",
    parameters: {
      type: "object",
      properties: { body: { type: "string", description: "The text of the note." } },
      required: ["body"],
      additionalProperties: false,
    },
  },
};

const MESSAGES = [
  { role: "system", content: "You choose one step at a time. If a tool covers the request, call it." },
  { role: "user", content: "اكتبلي ملاحظة فيها: الاجتماع بكرة الساعة ٥" },
];

for (const model of models) {
  const started = Date.now();
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: MESSAGES, tools: [TOOL], tool_choice: "auto", temperature: 0, max_tokens: 300 }),
    });
    const body = await response.text();
    const elapsed = Date.now() - started;
    if (!response.ok) {
      console.log(`${model}\tREFUSED\t${response.status}\t${body.replace(/\s+/g, " ").slice(0, 220)}`);
      continue;
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      console.log(`${model}\tNO_CALL\t${elapsed}ms\tunparseable body: ${body.slice(0, 120)}`);
      continue;
    }
    const choice = (parsed as { choices?: Array<{ message?: { tool_calls?: unknown[]; content?: string } }> }).choices?.[0];
    const calls = Array.isArray(choice?.message?.tool_calls) ? choice!.message!.tool_calls! : [];
    if (calls.length > 0) {
      const first = calls[0] as { function?: { name?: string; arguments?: string } };
      const name = first.function?.name ?? "";
      const args = first.function?.arguments ?? "";
      const filled = (() => {
        try {
          const value = JSON.parse(args);
          return value && typeof value === "object" && typeof (value as { body?: unknown }).body === "string" && (value as { body: string }).body.trim().length > 0;
        } catch {
          return false;
        }
      })();
      console.log(`${model}\tTOOL_CALL\t${elapsed}ms\t${name}\t${filled ? "arguments filled" : "ARGUMENTS EMPTY"}`);
      continue;
    }
    console.log(`${model}\tNO_CALL\t${elapsed}ms\t${String(choice?.message?.content ?? "").replace(/\s+/g, " ").slice(0, 160)}`);
  } catch (error) {
    console.log(`${model}\tERROR\t${error instanceof Error ? error.message : String(error)}`);
  }
}
