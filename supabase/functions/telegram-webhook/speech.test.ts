/**
 * Voice in and voice out, without a network.
 *
 * The provider calls are stubbed, so what is tested is the contract that
 * matters: the user's own key is fetched per request, the audio goes to the
 * provider as-is, and a missing key or an empty transcript becomes a code the
 * channel can turn into a sentence.
 */

import {
  createSpeech,
  MAX_SPEECH_CHARS,
  speechFits,
  speechPlainText,
  STT_LANGUAGE,
  STT_MODEL,
  wantsVoice,
} from "./speech.ts";
import { assert, assertEquals, assertIncludes } from "./test_support.ts";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function harness(options: {
  secret?: string | null;
  transcript?: string;
  status?: number;
  audio?: Uint8Array;
} = {}) {
  const calls: Call[] = [];
  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers, body: init?.body });
    if (url.includes("/rest/v1/rpc/telegram_speech_secret")) {
      if (options.secret === null) {
        return Promise.resolve(new Response("{}", { status: 404 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(options.secret ?? "user-key"), {
          status: 200,
        }),
      );
    }
    if (options.status && options.status >= 400) {
      return Promise.resolve(
        new Response(JSON.stringify({ err_msg: "nope" }), {
          status: options.status,
        }),
      );
    }
    if (url.includes("/v1/audio/speech")) {
      return Promise.resolve(
        Response.json({ audio_data: btoa("\u0001\u0002\u0003\u0004\u0005") }),
      );
    }
    if (url.includes("/v1/listen")) {
      return Promise.resolve(
        Response.json({
          results: {
            channels: [{
              alternatives: [{
                transcript: options.transcript ?? "إيه أخبار الشغل؟",
                confidence: 0.97,
              }],
            }],
          },
        }),
      );
    }
    return Promise.resolve(
      new Response(
        (options.audio ?? new Uint8Array([7, 7, 7])).slice().buffer as ArrayBuffer,
        { status: 200 },
      ),
    );
  };
  const speech = createSpeech({
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl,
    log: () => {},
  });
  return { speech, calls };
}

Deno.test("a voice note is transcribed with the user's own key", async () => {
  const { speech, calls } = harness({ secret: "dg-user-key" });
  const result = await speech.transcribe({
    userId: "user-1",
    bytes: new Uint8Array([1, 2, 3]),
    mimeType: "audio/ogg",
  });
  assert(result.ok, "transcription should succeed");
  assertEquals(result.text, "إيه أخبار الشغل؟");
  assertEquals(result.confidence, 0.97);

  const keyCall = calls.find((call) =>
    call.url.includes("/rpc/telegram_speech_secret")
  );
  assert(keyCall, "the key should be fetched from the vault");
  assertEquals(
    JSON.parse(String(keyCall.body)).p_slot,
    "deepgram",
    "voice in must use the deepgram slot",
  );

  const listen = calls.find((call) => call.url.includes("/v1/listen"));
  assert(listen, "deepgram should be called");
  assertIncludes(listen.url, `model=${STT_MODEL}`);
  assertIncludes(listen.url, `language=${STT_LANGUAGE}`);
  assertEquals(listen.headers.Authorization, "Token dg-user-key");
  assertEquals(listen.headers["Content-Type"], "audio/ogg");
  assertEquals(
    (listen.body as Uint8Array).byteLength,
    3,
    "the audio must go to the provider untouched",
  );
});

Deno.test("no deposited key means no transcription and no provider call", async () => {
  const { speech, calls } = harness({ secret: null });
  const result = await speech.transcribe({
    userId: "user-1",
    bytes: new Uint8Array([1]),
    mimeType: "audio/ogg",
  });
  assert(!result.ok, "transcription should fail without a key");
  assertEquals(result.code, "no_key");
  assert(
    !calls.some((call) => call.url.includes("/v1/listen")),
    "nothing should be sent to deepgram without a key",
  );
});

Deno.test("silence comes back as an empty transcript, not as an answer", async () => {
  const { speech } = harness({ transcript: "   " });
  const result = await speech.transcribe({
    userId: "user-1",
    bytes: new Uint8Array([1]),
    mimeType: "audio/ogg",
  });
  assert(!result.ok, "an empty transcript is not a message");
  assertEquals(result.code, "empty");
});

Deno.test("a provider error is reported as a provider error", async () => {
  const { speech } = harness({ status: 502 });
  const result = await speech.transcribe({
    userId: "user-1",
    bytes: new Uint8Array([1]),
    mimeType: "audio/ogg",
  });
  assert(!result.ok, "transcription should fail");
  assertEquals(result.code, "provider");
});

Deno.test("the answer is spoken in the channel's voice, with the user's own key", async () => {
  // The assertion moved here because the product moved: a spoken reply now runs through Speechify,
  // and the ElevenLabs path it used to assert is no longer the path that speaks.
  const { speech, calls } = harness({ secret: "sp-user-key" });
  const spoken = await speech.speak({
    userId: "user-1",
    text: "**تمام** يا فندم، المشروع ماشي.",
  });
  assert(spoken.ok, "speech should succeed");
  assertEquals(spoken.mimeType, "audio/mpeg");
  assert(spoken.bytes.byteLength > 0, "audio came back empty");

  const keyCall = calls.find((call) =>
    call.url.includes("/rpc/telegram_speech_secret")
  );
  assert(keyCall, "the key should be fetched from the vault");
  assertEquals(
    JSON.parse(String(keyCall.body)).p_slot,
    "speechify",
    "voice out must use the speechify slot",
  );

  const synth = calls.find((call) => call.url.includes("/v1/audio/speech"));
  assert(synth, "speechify should be called");
  assertEquals(synth.headers["Authorization"], "Bearer sp-user-key");
  const body = JSON.parse(String(synth.body)) as {
    input: string;
    voice_id: string;
    audio_format: string;
  };
  assertEquals(body.voice_id, "aicha", "the channel speaks in its own voice");
  assertEquals(body.audio_format, "mp3");
  assertEquals(
    body.input,
    "تمام يا فندم، المشروع ماشي.",
    "markdown must not be read aloud",
  );
});

Deno.test("a long answer is not spoken at all", async () => {
  const { speech, calls } = harness();
  const spoken = await speech.speak({
    userId: "user-1",
    text: "ط".repeat(MAX_SPEECH_CHARS + 1),
  });
  assert(!spoken.ok, "a long answer should not be spoken");
  assertEquals(spoken.code, "too_long");
  assert(
    !calls.some((call) => call.url.includes("/v1/text-to-speech/")),
    "no credits should be spent on an answer that will not be spoken",
  );
});

Deno.test("voice is asked for, never assumed", () => {
  for (
    const ask of [
      "رد بصوت",
      "ردّ بصوت لو سمحت",
      "بالفويس",
      "قولها بصوت",
      "سمعني",
      "سمّعني الرد",
      "reply by voice",
      "الفويس ده أحسن",
    ]
  ) {
    assert(wantsVoice(ask), `should read as a voice request: ${ask}`);
  }
  for (
    const quiet of [
      "إيه الأخبار؟",
      "صوت المكالمة كان واطي",
      "ابعتلي الملف",
      "invoice للشهر ده",
      "",
    ]
  ) {
    assert(!wantsVoice(quiet), `should not read as a voice request: ${quiet}`);
  }
});

Deno.test("speech text drops the marks that only read well on a screen", () => {
  assertEquals(
    speechPlainText("## العنوان\n- **مهم**: [الرابط](https://x.test)"),
    "العنوان\nمهم: الرابط",
  );
  assertEquals(speechPlainText("`code` عادي"), "code عادي");
  assert(speechFits("قصير"), "a short answer fits");
  assert(!speechFits("ط".repeat(MAX_SPEECH_CHARS + 1)), "a long one does not");
});
