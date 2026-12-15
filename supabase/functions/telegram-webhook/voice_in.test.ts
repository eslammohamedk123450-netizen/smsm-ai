import {
  hearVoice,
  MAX_TRANSCRIPT_CHARS,
  VOICE_UNCLEAR_MARKER,
  transcriptLooksUnclear,
  voiceMarker,
} from "./voice_in.ts";
import { assert, assertEquals, assertIncludes } from "./test_support.ts";

const SENTENCE = {
  key_missing:
    "الخدمة مش مربوطة على الحساب ده لسه، فمقدرتش أنفّذ الطلب. كلّم المسؤول عن الحساب يربطها.",
  provider_failed:
    "حصلت مشكلة عند الخدمة وما خلّصتش الطلب. جرّب تاني بعد شوية.",
  bad_response: "الخدمة رجّعت حاجة مش صالحة. جرّب تاني، ولو اتكرر قول للمسؤول.",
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

Deno.test("a recording becomes the words that were said", async () => {
  const vault = vaultWith("k-123");
  const seen: { url: string; auth: string | null; body: string }[] = [];
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(input),
      auth: new Headers(init?.headers).get("authorization"),
      body: init?.body instanceof FormData ? "form" : String(init?.body ?? ""),
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({
          text: "  عايز أعرف ميعاد القطر بكرة  ",
          language: "ar",
          duration: 3.4,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  };

  const heard = await hearVoice({
    bytes: new Uint8Array([1, 2, 3, 4]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl,
  });

  assert(heard.ok, "a recording with words in it is heard");
  assertEquals(heard.text, "عايز أعرف ميعاد القطر بكرة");
  assertEquals(heard.seconds, 3.4);
  assertEquals(heard.failure, null);
  assertEquals(heard.marker, voiceMarker("عايز أعرف ميعاد القطر بكرة"));
  assertIncludes(heard.marker, "عايز أعرف ميعاد القطر بكرة");

  assertEquals(seen.length, 1);
  assertEquals(seen[0].url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assertEquals(seen[0].auth, "Bearer k-123");
  assertEquals(seen[0].body, "form");
  // The keys are listed first (the distributor needs to see them all to rank them), and the one it
  // chooses is the one spent.
  assertEquals(vault.calls.includes("suly_service_vault_list"), true);
  assertEquals(vault.calls.includes("suly_service_vault_use_secret"), true);
});

Deno.test("no key means no request and one sentence, not a provider name", async () => {
  const vault = vaultWith(null);
  let called = 0;
  const heard = await hearVoice({
    bytes: new Uint8Array([1]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });

  assertEquals(heard.ok, false);
  assertEquals(heard.failure, SENTENCE.key_missing);
  assertEquals(heard.marker, "");
  assertEquals(called, 0);
});

Deno.test("a refused provider is one Arabic sentence, never the provider", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array([1]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(new Response("upstream said no", { status: 500 })),
  });

  assertEquals(heard.ok, false);
  assertEquals(heard.failure, SENTENCE.provider_failed);
  const sentence = heard.failure ?? "";
  assert(
    !/groq|whisper|api|500/i.test(sentence),
    "the sentence names no provider and no status code",
  );
});

Deno.test("silence is a failure, not an empty message", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array([1]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(
        new Response(JSON.stringify({ text: "   " }), { status: 200 }),
      ),
  });

  assertEquals(heard.ok, false);
  assertEquals(heard.failure, SENTENCE.bad_response);
});

Deno.test("a long recording is cut, not refused", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array([1]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(
        new Response(JSON.stringify({ text: "ا".repeat(MAX_TRANSCRIPT_CHARS + 50) }), {
          status: 200,
        }),
      ),
  });

  assert(heard.ok, "a long recording is still heard");
  assertEquals(heard.text.length, MAX_TRANSCRIPT_CHARS);
});

Deno.test("no bytes never reaches the vault", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array(0),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
  });

  assertEquals(heard.ok, false);
  assertEquals(vault.calls.includes("suly_service_vault_use_secret"), false);
});

// ---------------------------------------------------------------------------
// A recording that was not heard is not answered as if it was
// ---------------------------------------------------------------------------

// The recording he sent at 22:55 on 15 Dec, exactly as the provider returned it, and the answer it
// produced: «أهو الكتاب نفسه… فمش فيه معلومة عن سعر الدولار». She guessed at a mangled sentence.
const GARBLED = "مصير فولد إلى أخبار ساعة كام دولات";

Deno.test("a mishearing is caught by the provider's own confidence", () => {
  assertEquals(
    transcriptLooksUnclear({ text: GARBLED, seconds: 4, confidence: 0.4 }),
    true,
  );
  assertEquals(
    transcriptLooksUnclear({ text: GARBLED, seconds: 4, confidence: 0.92 }),
    false,
    "the words are odd but the provider heard them; the model still reads them",
  );
});

Deno.test("a short clear note is never called unclear", () => {
  assertEquals(transcriptLooksUnclear({ text: "تمام", seconds: 1, confidence: 0.97 }), false);
  assertEquals(transcriptLooksUnclear({ text: "عايز أعرف ميعاد القطر بكرة", seconds: 3.4, confidence: null }), false);
});

Deno.test("arabic that comes back with no arabic letter in it was not heard", () => {
  assertEquals(transcriptLooksUnclear({ text: "masr fold el dollar kam", seconds: 3, confidence: null }), true);
  assertEquals(transcriptLooksUnclear({ text: "سعر الدولار كام النهاردة", seconds: 3, confidence: null }), false);
});

Deno.test("a long recording with almost no words in it was invented, not heard", () => {
  assertEquals(transcriptLooksUnclear({ text: "كام دولار", seconds: 20, confidence: null }), true);
  assertEquals(transcriptLooksUnclear({ text: "كام دولار", seconds: 2, confidence: null }), false);
});

Deno.test("an unclear recording carries the token and no words", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array([1, 2, 3]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ text: GARBLED, language: "ar", duration: 22 }),
          { status: 200 },
        ),
      ),
  });

  assert(heard.ok, "the person still gets an answer, in her voice");
  assertEquals(heard.unclear, true);
  assertEquals(heard.text, "", "nothing guessed is handed on");
  assert(heard.marker.includes(VOICE_UNCLEAR_MARKER), heard.marker);
  assertEquals(heard.marker.includes(GARBLED), false, "the garbled words must not reach the model");
});

Deno.test("a recording that was heard carries no token", async () => {
  const vault = vaultWith("k-123");
  const heard = await hearVoice({
    bytes: new Uint8Array([1, 2, 3]),
    mime: "audio/ogg",
    filename: null,
    userId: "u-1",
    rpc: vault.rpc,
    env: emptyEnv,
    fetchImpl: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ text: "عايز أعرف ميعاد القطر بكرة", language: "ar", duration: 3.4 }),
          { status: 200 },
        ),
      ),
  });

  assert(heard.ok, "a clear recording is heard");
  assertEquals(heard.unclear, false);
  assertEquals(heard.marker.includes(VOICE_UNCLEAR_MARKER), false);
});
