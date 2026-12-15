import { assertEquals, assertIncludes, assertNotIncludes, assert } from "../telegram-webhook/test_support.ts";
import { MediaError, mediaFailureText } from "../_shared/media_generation.ts";
import { filenameFor, NO_ANSWER_SENTENCE, voiceTurn } from "./voice_turn.ts";

const KEY_MISSING = mediaFailureText(new MediaError("key_missing", "test"));

function hearWith(text: string) {
  const seen: { bytes: number; mime: string; filename: string }[] = [];
  return {
    seen,
    hear: (input: { bytes: Uint8Array; mime: string; filename: string }) => {
      seen.push({ bytes: input.bytes.length, mime: input.mime, filename: input.filename });
      return Promise.resolve({ text, seconds: 3 });
    },
  };
}

function chatWith(answer: string, ok = true, status = 200, failure: string | null = null) {
  const seen: { message: string; conversationId: string | null; requestId: string | null }[] = [];
  return {
    seen,
    chat: (input: { message: string; conversationId: string | null; requestId: string | null }) => {
      seen.push(input);
      return Promise.resolve({ ok, status, answer, failure });
    },
  };
}

function speakWith(ok = true, failure: string | null = null) {
  const seen: string[] = [];
  return {
    seen,
    speak: (input: { text: string }) => {
      seen.push(input.text);
      return Promise.resolve({
        ok,
        bytes: ok ? new Uint8Array([1, 2, 3]) : new Uint8Array(0),
        mime: "audio/mpeg",
        seconds: ok ? 7 : null,
        failure,
      });
    },
  };
}

Deno.test("a recording becomes one turn: heard, answered by site-chat, then spoken", async () => {
  const ear = hearWith("عايز أعرف ميعاد الاجتماع بكرة");
  const brain = chatWith("الميعاد بكرة الساعة سبعة.");
  const mouth = speakWith();

  const result = await voiceTurn({
    audio: new Uint8Array([9, 9, 9, 9]),
    mime: "audio/webm;codecs=opus",
    conversationId: "conv-1",
    requestId: "req-1",
    hear: ear.hear,
    chat: brain.chat,
    speak: mouth.speak,
  });

  assertEquals(result.kind, "heard");
  if (result.kind !== "heard") return;

  // The words reach the one answer path, with the same line Telegram's voice notes carry.
  assertEquals(brain.seen.length, 1);
  assertIncludes(brain.seen[0].message, "عايز أعرف ميعاد الاجتماع بكرة");
  assertIncludes(brain.seen[0].message, "رسالة صوتية");
  assertEquals(brain.seen[0].conversationId, "conv-1");
  assertEquals(brain.seen[0].requestId, "req-1");

  // Her answer is her answer: not rewritten on the way to being spoken.
  assertEquals(result.text, "الميعاد بكرة الساعة سبعة.");
  assertEquals(mouth.seen[0], "الميعاد بكرة الساعة سبعة.");

  assertEquals(result.spoken, true);
  assertEquals(result.audio?.length, 3);
  assertEquals(result.audioMime, "audio/mpeg");
  assertEquals(result.seconds, 7);
  assertEquals(result.note, null);
  assertEquals(result.transcript, "عايز أعرف ميعاد الاجتماع بكرة");
});

Deno.test("the recording is handed over as the format it was recorded in", () => {
  assertEquals(filenameFor("audio/webm;codecs=opus"), "voice.webm");
  assertEquals(filenameFor("audio/mp4"), "voice.m4a");
  assertEquals(filenameFor("audio/ogg"), "voice.ogg");
  assertEquals(filenameFor(""), "voice.webm");
});

Deno.test("a recording nobody can hear is one sentence and no turn", async () => {
  const brain = chatWith("مش المفروض نوصل هنا");
  const mouth = speakWith();

  const result = await voiceTurn({
    audio: new Uint8Array([1]),
    mime: "audio/webm",
    conversationId: "conv-1",
    requestId: "req-1",
    hear: () => Promise.reject(new MediaError("key_missing", "test")),
    chat: brain.chat,
    speak: mouth.speak,
  });

  assertEquals(result.kind, "failed");
  if (result.kind !== "failed") return;
  assertEquals(result.status, 422);
  assertEquals(result.sentence, KEY_MISSING);
  // Nothing was answered and nothing was spoken: a turn she did not hear is not a turn.
  assertEquals(brain.seen.length, 0);
  assertEquals(mouth.seen.length, 0);
});

Deno.test("an empty transcript is a failure, not a message she answers", async () => {
  const brain = chatWith("مش المفروض نوصل هنا");
  const result = await voiceTurn({
    audio: new Uint8Array([1]),
    mime: "audio/webm",
    conversationId: null,
    requestId: null,
    hear: () => Promise.resolve({ text: "   ", seconds: 2 }),
    chat: brain.chat,
    speak: speakWith().speak,
  });

  assertEquals(result.kind, "failed");
  if (result.kind !== "failed") return;
  assertEquals(result.status, 422);
  assertEquals(brain.seen.length, 0);
});

Deno.test("no recording at all is refused before any request is made", async () => {
  let heard = 0;
  const result = await voiceTurn({
    audio: new Uint8Array(0),
    mime: "audio/webm",
    conversationId: null,
    requestId: null,
    hear: () => {
      heard += 1;
      return Promise.resolve({ text: "x", seconds: 1 });
    },
    chat: chatWith("x").chat,
    speak: speakWith().speak,
  });

  assertEquals(result.kind, "failed");
  assertEquals(heard, 0);
});

Deno.test("a failed recording of the answer costs the sound, never the answer", async () => {
  const result = await voiceTurn({
    audio: new Uint8Array([4]),
    mime: "audio/webm",
    conversationId: "conv-1",
    requestId: "req-1",
    hear: () => Promise.resolve({ text: "قولي حاجة", seconds: 1 }),
    chat: chatWith("أهلاً بيك.").chat,
    speak: () => Promise.reject(new MediaError("rate_limited", "test")),
  });

  assertEquals(result.kind, "heard");
  if (result.kind !== "heard") return;
  assertEquals(result.text, "أهلاً بيك.");
  assertEquals(result.spoken, false);
  assertEquals(result.audio, null);
  assertEquals(result.note, mediaFailureText(new MediaError("rate_limited", "test")));
});

Deno.test("an answer path that answers nothing is one sentence, not an empty bubble", async () => {
  const result = await voiceTurn({
    audio: new Uint8Array([4]),
    mime: "audio/webm",
    conversationId: "conv-1",
    requestId: "req-1",
    hear: () => Promise.resolve({ text: "قولي حاجة", seconds: 1 }),
    chat: () => Promise.reject(new Error("network")),
    speak: speakWith().speak,
  });

  assertEquals(result.kind, "failed");
  if (result.kind !== "failed") return;
  assertEquals(result.status, 502);
  assertEquals(result.sentence, NO_ANSWER_SENTENCE);
});

Deno.test("the answer path's own sentence is the one he reads", async () => {
  const sentence = "مش قادر أرد دلوقتي، جرّب تاني.";
  const result = await voiceTurn({
    audio: new Uint8Array([4]),
    mime: "audio/webm",
    conversationId: "conv-1",
    requestId: "req-1",
    hear: () => Promise.resolve({ text: "قولي حاجة", seconds: 1 }),
    chat: chatWith("", false, 500, sentence).chat,
    speak: speakWith().speak,
  });

  assertEquals(result.kind, "failed");
  if (result.kind !== "failed") return;
  assertEquals(result.sentence, sentence);
});

Deno.test("this path owns no persona and no model", async () => {
  // The site door's voice asks site-chat for the answer; it must never grow a prompt of its own.
  const turn = await Deno.readTextFile(new URL("./voice_turn.ts", import.meta.url));
  const door = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  for (const source of [turn, door]) {
    assertNotIncludes(source, "gpt-6-luna");
    assertNotIncludes(source, "MINIMAL_CHAT_PERSONA");
    assertNotIncludes(source, "أنا سولينا");
    assertNotIncludes(source, "system");
  }
  assertIncludes(door, "/functions/v1/site-chat");
  assert(door.includes("speakAnswer"), "the answer is spoken by the module Telegram already uses");
  assert(door.includes("transcribeForUser"), "the recording is heard by the module Telegram already uses");
});
