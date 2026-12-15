import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boundEvidenceResult, evidenceIssues, honestyNotes } from "./evidence_state.ts";

// The live turn that named this, 15 Dec: «الدولار بكام النهاردة» came back saying that the read step
// had run and its result never reached her. The read had reached her. A skill that answers with a
// sentence used to store that sentence raw in the evidence list, the list is parsed, and a raw Arabic
// string is not JSON, so the tool was counted as unreadable and the note was appended to the answer.

Deno.test("a spoken sentence is stored as a JSON object, so the evidence parses", () => {
  const spoken = "عندي وصول لريبو واحد، قراءة فقط.";
  // What onToolResult now builds for a skill that answers with a sentence and returns no handles.
  const serialized = JSON.stringify({ text: spoken });
  const bounded = boundEvidenceResult("github.connection_scope", serialized, 0, 100000);
  assertEquals(bounded.entry !== null, true);
  const parsed = JSON.parse(bounded.entry!.result) as { text?: string };
  assertEquals(parsed.text, spoken, "the sentence did not survive the envelope");
  assertEquals(evidenceIssues([bounded.entry!]).unreadable, [], "a spoken result was counted as unreadable");
  assertEquals(honestyNotes({ entries: [bounded.entry!] }), [], "the lost-result note fired on a result that is in hand");
});

Deno.test("the old shape is still refused by the parser, and it no longer becomes a sentence", () => {
  // Kept as the reason for the change: the raw sentence is exactly what the parser refuses, and the
  // entry is still named on the request row where we can see it. What it no longer does is reach him:
  // the note about our own plumbing was deleted with the branch that appended it.
  const raw = boundEvidenceResult("github.connection_scope", "عندي وصول لريبو واحد، قراءة فقط.", 0, 100000);
  assertEquals(evidenceIssues([raw.entry!]).unreadable, ["github.connection_scope"]);
  assertEquals(honestyNotes({ entries: [raw.entry!] }).length, 0);
});
