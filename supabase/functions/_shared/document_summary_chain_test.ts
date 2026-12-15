// The approved model order is walked by the job, not just by the chat.
//
// Measured 15 Dec: provider 9 (gpt-6-luna) answered HTTP 402 «the API key has passed its spending
// limit». Both book jobs ended all_parts_failed in two seconds with zero part attempts, and the
// memory judgement uses the same provider, so nothing could be summarised and nothing remembered.
// A provider with no credit left is capacity, not a verdict on the book.
import { assertEquals } from "jsr:@std/assert@1";
import { APPROVED_MODEL_CHAIN, providerCompleteChain } from "./document_summary_job.ts";

function fakeFetch(behaviour: (model: string) => { status: number; content?: string }) {
  const asked: string[] = [];
  const fetchImpl = (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.includes("suly_service_get_active_provider_key")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { p_model_identifier?: string };
      return Promise.resolve(
        new Response(JSON.stringify([{ api_key: `key-for-${body.p_model_identifier}` }]), { status: 200 }),
      );
    }
    if (href.includes("/ai_providers")) {
      return Promise.resolve(
        new Response(JSON.stringify([{ base_url: "https://gateai.online/api/v1" }]), { status: 200 }),
      );
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const model = String(body.model ?? "");
    asked.push(model);
    const answer = behaviour(model);
    if (answer.status !== 200) return Promise.resolve(new Response("quota", { status: answer.status }));
    return Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: answer.content ?? "" } }] }), { status: 200 }),
    );
  };
  return { asked, fetchImpl: fetchImpl as unknown as typeof fetch };
}

Deno.test("a model out of credit moves the job to the next model in the approved order", async () => {
  const fake = fakeFetch((model) => model === "gpt-6-luna" ? { status: 402 } : { status: 200, content: "ملخص الكتاب" });
  const complete = await providerCompleteChain({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    fetchImpl: fake.fetchImpl,
  });
  const answer = await complete([{ role: "user", content: "اقرأ" }], { maxTokens: 100 });
  assertEquals(answer, "ملخص الكتاب");
  assertEquals(fake.asked, ["gpt-6-luna", "deepseek-v4-flash:free"]);
});

Deno.test("only an exhausted order fails, and it says what the last model said", async () => {
  const fake = fakeFetch(() => ({ status: 402 }));
  const complete = await providerCompleteChain({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    fetchImpl: fake.fetchImpl,
  });
  let message = "";
  try {
    await complete([{ role: "user", content: "اقرأ" }], { maxTokens: 10 });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assertEquals(message, "provider_http_402");
  assertEquals(fake.asked.length, APPROVED_MODEL_CHAIN.length, "every model in the order was asked once");
  assertEquals(fake.asked, APPROVED_MODEL_CHAIN.map((model) => model.model));
});

Deno.test("a provider that cannot be reached is capacity too, not the end of the book", async () => {
  const fake = fakeFetch((model) => model === "gpt-6-luna" ? { status: 503 } : { status: 200, content: "تم" });
  const complete = await providerCompleteChain({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    fetchImpl: fake.fetchImpl,
  });
  assertEquals(await complete([{ role: "user", content: "اقرأ" }], { maxTokens: 10 }), "تم");
  assertEquals(fake.asked, ["gpt-6-luna", "deepseek-v4-flash:free"]);
});
