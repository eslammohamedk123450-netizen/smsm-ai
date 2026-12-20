import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runDirectTurn } from "./direct_turn.ts";
import { MINIMAL_CHAT_MODEL, MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";
import { buildUserTaskPrompt } from "./user_task_prompt.ts";

interface Call {
  url: string;
  body: unknown;
}

/**
 * The provider answer plus the reads and writes the direct path makes around it.
 *
 * Since v86 the path asks the model one question before it answers: TOOL or CHAT, in four tokens.
 * The fake answers that call from `verdict`, so a test states which way the routing went instead of
 * inferring it from a word list that no longer exists.
 */
function scriptedFetch(
  options: { verdict?: "CHAT" | "TOOL"; status?: number; content?: string } = {},
) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    // The door opens a turn row at entry and closes it in a finally. It answers with the row it
    // created, because an insert that returns nothing is a turn whose close cannot name it.
    if (url.includes("suly_ai_request_events")) {
      return Promise.resolve(new Response(JSON.stringify([{ id: 1 }]), { status: 201 }));
    }
    // The lane and its key in one answer, ahead of the plain lane read this url contains.
    if (url.includes("rpc/suly_lane_models_with_key")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([
            { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" },
          ]),
          { status: 200 },
        ),
      );
    }
    if (url.includes("rpc/suly_lane_models")) {
      return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
    }
    if (url.includes("ai_models")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
          { status: 200 },
        ),
      );
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      return new Response(JSON.stringify([{ api_key: "test-key" }]), { status: 200 });
    }
    if (url.includes("ai_providers")) {
      return new Response(JSON.stringify([{ base_url: "https://provider.test/v1" }]), { status: 200 });
    }
    if (url.includes("/chat/completions")) {
      const isClassifier = (body as { max_tokens?: number })?.max_tokens === 4;
      if (isClassifier) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: options.verdict ?? "CHAT" } }] }),
          { status: 200 },
        );
      }
      const status = options.status ?? 200;
      if (status !== 200) return new Response("the provider refused", { status });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: options.content ?? "الملخص جاهز." } }] }),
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
  const answer = calls
    .filter((call) => call.url.includes("/chat/completions"))
    .map((call) => call.body as { model: string; max_tokens: number; messages: { role: string; content: string }[] })
    .find((body) => body.max_tokens !== 4);
  assertEquals(answer?.model, MINIMAL_CHAT_MODEL);
  // The persona must open the one system message; memory appends after it, inside that same
  // message. Equality here would silently forbid memory, so the guard is prefix + one system message.
  const systemMessages = (answer?.messages ?? []).filter((message) => message.role === "system");
  assertEquals(systemMessages.length, 1, "the body carried more than one system message");
  assert(systemMessages[0].content.startsWith(MINIMAL_CHAT_PERSONA), "the persona is not the first characters of the system message");
  assertEquals(answer?.messages.at(-1), { role: "user", content: MAIL_SUMMARY_ASK });
});

Deno.test("a long task brief is no longer refused for its length - the model decides", async () => {
  const prompt = buildUserTaskPrompt({
    title: "ملخص الإيميلات",
    brief: "لخصلي الإيميلات المهمة النهاردة وابعتلي ملخص",
    cadence: "daily",
    timezone: "Africa/Cairo",
    runCount: 1,
    lastSummary: null,
  });
  assertEquals(prompt.length > 400, true);

  const chat = scriptedFetch({ verdict: "CHAT", content: "الملخص: مفيش حاجة مهمة." });
  assertEquals(
    await runDirectTurn(config(chat.fetchImpl), { userId: "u1", conversationId: "c1", message: prompt }),
    { kind: "answered", text: "الملخص: مفيش حاجة مهمة." },
  );

  const tool = scriptedFetch({ verdict: "TOOL" });
  assertEquals(
    await runDirectTurn(config(tool.fetchImpl), { userId: "u1", conversationId: "c1", message: prompt }),
    { kind: "not_this_path" },
  );
});

Deno.test("a department's agent turn is refused before any call, because the path has no tools", async () => {
  const { fetchImpl, calls } = scriptedFetch();
  const outcome = await runDirectTurn(config(fetchImpl), {
    userId: "u1",
    conversationId: null,
    message: "اكتبلي بوست عن المنتج الجديد",
    executionMode: "agent",
  });
  assertEquals(outcome, { kind: "not_this_path" });
  // Only provider calls count here: the direct path's decline log and the door's own turn row are
  // rows about the turn, not calls to a model, and the guard is that a department turn never reaches
  // one. Changed on 16 Dec by the deploy lane when the door started opening a row at entry - the
  // guard is unchanged, and the row is asserted below so the exclusion is not a hole.
  const nonModelRows = ["suly_message_model_log", "suly_ai_request_events"];
  const providerCalls = calls.filter((call) => {
    const url = String((call as { url?: string }).url ?? "");
    return !nonModelRows.some((row) => url.includes(row));
  });
  assertEquals(providerCalls.length, 0);
  const doorRows = calls.filter((call) => String((call as { url?: string }).url ?? "").includes("suly_ai_request_events"));
  assert(doorRows.length > 0, "the door's row must be written even for a turn this path refuses");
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
