import { MAX_SPOKEN_CHARS, speakAnswer, speechText, wantsVoice } from "./voice_out.ts";
import { assert, assertEquals, assertIncludes } from "./test_support.ts";

const SENTENCE = {
  key_missing:
    "الخدمة مش مربوطة على الحساب ده لسه، فمقدرتش أنفّذ الطلب. كلّم المسؤول عن الحساب يربطها.",
  provider_failed:
    "حصلت مشكلة عند الخدمة وما خلّصتش الطلب. جرّب تاني بعد شوية.",
};

function vaultWith(key: string | null) {
  const calls: string[] = [];
  return {
    calls,
    rpc: (fn: string, _args: Record<string, unknown>) => {
      calls.push(fn);
      if (!key) {
        return Promise.resolve({
          data: null,
          error: { message: "permission_required" },
        });
      }
      return Promise.resolve({ data: key, error: null });
    },
  };
}

const emptyEnv = { get: () => undefined };

Deno.test("a voice request needs both the word and the asking", () => {
  assertEquals(wantsVoice("ابعتيلي صوت"), true);
  assertEquals(wantsVoice("ممكن تقوليها بصوتك؟"), true);
  assertEquals(wantsVoice("send me a voice note"), true);
  assertEquals(wantsVoice("عايز أسمع صوتك"), true);
  // The problem, not a request.
  assertEquals(wantsVoice("الصوت مش شغال عندي"), false);
  assertEquals(wantsVoice("ليه مش بتردي بصوت"), false);
  assertEquals(wantsVoice("ابعتلي الإيميل"), false);
  assertEquals(wantsVoice(""), false);
});

Deno.test("markdown is spoken as words", () => {
  const spoken = speechText(
    "تمام **يا سامي**، الميعاد `7:40` واللينك https://example.com/x موجود.",
  );
  assert(!spoken.includes("**"), "no bold marks are read out");
  assert(!spoken.includes("https://"), "no url is read out");
  assertIncludes(spoken, "الميعاد 7:40");
});

Deno.test("a long answer is cut at a sentence end, not mid-word", () => {
  const long = "ده أول جملة. ".repeat(200);
  const spoken = speechText(long);
  assert(spoken.length <= MAX_SPOKEN_CHARS, "the provider ceiling is kept");
  assert(spoken.endsWith("."), "the cut lands on a sentence end");
});

Deno.test("the answer is spoken with his own key", async () => {
  const vault = vaultWith("k-9");
  const seen: { url: string; auth: string | null; body: string }[] = [];
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(input),
      auth: new Headers(init?.headers).get("authorization"),
      body: String(init?.body ?? ""),
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({
          audio_data: btoa("voice-bytes"),
          audio_format: "mp3",
          speech_marks: [{ start: 0, end: 1400, value: "x" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  };

  const spoken = await speakAnswer({
    text: "الميعاد بكرة الساعة سبعة وأربعين.",
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl,
  });

  assert(spoken.ok, "an answer with words in it is spoken");
  assertEquals(spoken.mime, "audio/mpeg");
  assert(spoken.bytes.length > 0, "audio came back");
  assertEquals(seen.length, 1);
  assertEquals(seen[0].url, "https://api.sws.speechify.com/v1/audio/speech");
  assertEquals(seen[0].auth, "Bearer k-9");
  assertIncludes(seen[0].body, "الميعاد بكرة");
  // The keys are listed first (the distributor needs to see them all to rank them), and the one it
  // chooses is the one spent.
  assertEquals(vault.calls.includes("suly_service_vault_list"), true);
  assertEquals(vault.calls.includes("suly_service_vault_use_secret"), true);
});

Deno.test("no key means no request and one sentence", async () => {
  const vault = vaultWith(null);
  let called = 0;
  const spoken = await speakAnswer({
    text: "أي كلام",
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });

  assertEquals(spoken.ok, false);
  assertEquals(spoken.failure, SENTENCE.key_missing);
  assertEquals(called, 0);
});

Deno.test("a refused provider is one sentence with no provider in it", async () => {
  const vault = vaultWith("k-9");
  const spoken = await speakAnswer({
    text: "أي كلام",
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(new Response("nope", { status: 502 })),
  });

  assertEquals(spoken.ok, false);
  assertEquals(spoken.failure, SENTENCE.provider_failed);
  assert(
    !/speechify|502|api/i.test(spoken.failure ?? ""),
    "the sentence names no provider and no status code",
  );
});

Deno.test("an empty answer is never sent as silence", async () => {
  const vault = vaultWith("k-9");
  const spoken = await speakAnswer({
    text: "   **  **  ",
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
  });

  assertEquals(spoken.ok, false);
  assertEquals(vault.calls.includes("suly_service_vault_use_secret"), false);
});
