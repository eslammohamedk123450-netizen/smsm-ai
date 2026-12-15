import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runDirectTurn } from "./direct_turn.ts";
import { MINIMAL_CHAT_MODEL, MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";
import { buildUserTaskPrompt } from "./user_task_prompt.ts";

interface Call {
  url: string;
  body: unknown;
}

/** The provider answer plus the reads and writes the direct path makes around it. */
function scriptedFetch(answer: { status?: number; content?: string } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes("suly_service_get_active_provider_key")) {
      return new Response(JSON.stringify([{ api_key: "test-key" }]), { status: 200 });
    }
    if (url.includes("ai_providers")) {
      return new Response(JSON.stringify([{ base_url: "https://provider.test/v1" }]), { status: 200 });
    }
    if (url.includes("/chat/completions")) {
      const status = answer.status ?? 200;
      if (status !== 200) {
        return new Response("the provider refused", { status });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: answer.content ?? "الملخص جاهز." } }] }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 200 });
  }) as never;
  return { fetchImpl, calls };
}

const config = (fetchImpl: never) => ({
  supabaseUrl: "https://project.test",
  serviceRoleKey: "service-key",
  fetchImpl,
});

const MAIL_SUMMARY_ASK =
  "لخّص الإيميل ده في سطرين بالمصري: مين بيقول إيه، وإيه المطلوب مني.\n\nمن: a@b.com\nالموضوع: تجديد العقد\n\nالعقد بيتجدد آخر الشهر.";

Deno.test("a mail summary is answered on the path the chat door uses, not on a second one", async () => {
  const { fetchImpl, calls } = scriptedFetch({ content: "محمد بيسأل عن تجديد العقد آخر الشهر." });
  const outcome = await runDirectTurn(config(fetchImpl), {
    userId: "u1",
    conversationId: "c1",
    message: MAIL_SUMMARY_ASK,
  });
  assertEquals(outcome, { kind: "answered", text: "محمد بيسأل عن تجديد العقد آخر الشهر." });
  const providerCall = calls.find((call) => call.url.includes("/chat/completions"));
  const body = providerCall?.body as {
    model: string;
    messages: { role: string; content: string }[];
  };
  assertEquals(body.model, MINIMAL_CHAT_MODEL);
  assertEquals(body.messages[0], { role: "system", content: MINIMAL_CHAT_PERSONA });
  assertEquals(body.messages.at(-1), { role: "user", content: MAIL_SUMMARY_ASK });
});

Deno.test("a scheduled task's own brief is refused today, and nothing is called", async () => {
  const { fetchImpl, calls } = scriptedFetch();
  const prompt = buildUserTaskPrompt({
    title: "ملخص الإيميلات",
    brief: "لخصلي الإيميلات المهمة النهاردة وابعتلي ملخص",
    cadence: "daily",
    timezone: "Africa/Cairo",
    runCount: 1,
    lastSummary: null,
  });
  const outcome = await runDirectTurn(config(fetchImpl), {
    userId: "u1",
    conversationId: "c1",
    message: prompt,
  });
  assertEquals(outcome, { kind: "not_this_path" });
  assertEquals(calls.length, 0);
});

Deno.test("a department's agent turn is refused, because the direct path has no tools yet", async () => {
  const { fetchImpl, calls } = scriptedFetch();
  const outcome = await runDirectTurn(config(fetchImpl), {
    userId: "u1",
    conversationId: null,
    message: "اكتبلي بوست عن المنتج الجديد",
    executionMode: "agent",
  });
  assertEquals(outcome, { kind: "not_this_path" });
  assertEquals(calls.length, 0);
});

Deno.test("a provider refusal is this surface's failure, not a handover", async () => {
  const { fetchImpl } = scriptedFetch({ status: 500 });
  const outcome = await runDirectTurn(config(fetchImpl), {
    userId: "u1",
    conversationId: "c1",
    message: MAIL_SUMMARY_ASK,
  });
  assertEquals(outcome, { kind: "failed", reason: "provider_http_500" });
});
