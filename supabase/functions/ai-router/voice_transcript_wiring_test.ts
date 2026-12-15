// Where the transcript rule is switched on.
//
// The rule itself lives in _shared/voice_mode_prompt.ts and is tested there. What this file pins is
// the wire: the rule is added when the message carries the recording's marker, and never for every
// spoken turn. The voice mode makes a typed message a spoken turn too, and telling the model a
// typed message may be misheard would have her ask him to repeat something he wrote.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("the transcript rule is wired to the marker, not to the voice flag", () => {
  assertStringIncludes(source, "transcript: isVoiceNote(latestUserMessage)");
  // The second wire, added 15 Dec: a recording the channel could not trust is marked with a token
  // instead of words, and the rule that says "do not guess" is switched on by that token.
  assertStringIncludes(source, "unclear: isUnclearVoice(latestUserMessage)");
  assertStringIncludes(
    source,
    'import { isUnclearVoice, isVoiceNote, stripVoiceMarker } from "../_shared/voice_marker.ts";',
  );
});

Deno.test("no call site asks for the transcript rule unconditionally", () => {
  const calls = (source.match(/voiceTurnInstruction\(/g) ?? []).length;
  assertEquals(
    calls,
    1,
    "a second call site was added without deciding what it knows about a recording",
  );
});
