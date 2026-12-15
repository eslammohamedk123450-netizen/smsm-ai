// His voice note must classify as what he said, not as what our marker says.
import { assert, assertEquals } from "jsr:@std/assert";
import {
  VOICE_UNCLEAR_TOKEN,
  isUnclearVoice,
  isVoiceNote,
  stripVoiceMarker,
} from "./voice_marker.ts";
import { detectComposioToolkitRequest } from "./composio.ts";

const HIS_WORDS = "مساء الخير لخصيلي اخر خمس ايميل التي اتبعتتلي على الجيميل";
const MARKER = "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]";

Deno.test("the marker comes off, and only the marker", () => {
  assertEquals(stripVoiceMarker(`${MARKER}\n${HIS_WORDS}`), HIS_WORDS);
  assertEquals(stripVoiceMarker(`${MARKER} ${HIS_WORDS}`), HIS_WORDS);
  assertEquals(stripVoiceMarker(HIS_WORDS), HIS_WORDS);
  assert(isVoiceNote(`${MARKER}\n${HIS_WORDS}`));
  assert(!isVoiceNote(HIS_WORDS));
});

Deno.test("his voice note is a gmail READ, which is what it always was", () => {
  // The sentence was read as a request to SEND because our marker says «رسالة … إلى». Both halves of the
  // fix are pinned here: the write pattern now needs a verb, and the marker never reaches the classifier.
  const withMarker = detectComposioToolkitRequest(`${MARKER}\n${HIS_WORDS}`);
  const stripped = detectComposioToolkitRequest(stripVoiceMarker(`${MARKER}\n${HIS_WORDS}`));
  assertEquals(withMarker?.toolkit, "gmail");
  assertEquals(withMarker?.intent, "read", "our marker must not turn a read into a write");
  assertEquals(stripped?.toolkit, "gmail");
  assertEquals(stripped?.intent, "read");
});

Deno.test("a real request to send mail is still a write", () => {
  for (const said of ["ابعت إيميل لسامي", "أرسل إيميل لبابا", "رد على إيميل نون", "اكتب مسودة إيميل لنفسي"]) {
    const intent = detectComposioToolkitRequest(said);
    assertEquals(intent?.toolkit, "gmail", said);
    assertEquals(intent?.intent, "write", said);
  }
});

Deno.test("a recording nobody could hear is announced, and has no words to show", () => {
  const message = `[رسالة صوتية من صاحب الحساب]\n${VOICE_UNCLEAR_TOKEN}`;
  assert(isVoiceNote(message), "it is still a spoken turn: the answer is spoken and short");
  assert(isUnclearVoice(message));
  assertEquals(stripVoiceMarker(message), "", "his thread shows no words he did not say");
  assert(!isUnclearVoice("[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]\nتمام"));
});
