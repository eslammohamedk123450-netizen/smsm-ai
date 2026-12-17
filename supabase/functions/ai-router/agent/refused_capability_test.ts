import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { blockedCapabilityNotes, refusedOnlyAskedCapability, schemaToolsFor, type GatedTool } from "./routing_policy.ts";

// The live picture turn, 15 Dec: the gate refused media.image_generate for a sentence that asked for
// nothing else, the planner was never told, the model wrote prose, the reviewer withheld it, and the
// person read «مش هبعتلك إجابة مش متأكد منها». The two functions here are what stop a refused
// capability from looking like a capability that never existed.

const blockedImage: GatedTool = {
  name: "media.image_generate",
  available: false,
  code: "no_image_provider",
  insteadAr: "مفيش مزود عندنا بيولّد صور، فمش هدّعي إني عملت صورة.",
};

const blockedSearch: GatedTool = {
  name: "web.search",
  available: false,
  code: "no_search_key",
  insteadAr: "مفيش مفتاح بحث حي متظبط، فمش هقولك معلومة حديثة كأني شفتها.",
};

Deno.test("the planner is told the reason and never the wording", () => {
  // 17 Dec: this note carried insteadAr - the sentence written for the person - and a planner that
  // found nothing better repeated it. A message about a broken boiler was answered with the montage
  // line. The reason is the planner's; the sentence is the person's.
  const notes = blockedCapabilityNotes([blockedImage, blockedSearch]);
  assertEquals(notes, [
    "media.image_generate (no_image_provider)",
    "web.search (no_search_key)",
  ]);
  for (const note of notes) {
    assertEquals(note.includes(blockedImage.insteadAr), false, note);
    assertEquals(note.includes(blockedSearch.insteadAr), false, note);
  }
  assertEquals(blockedCapabilityNotes([]), []);
});

Deno.test("a message no route matched gets no tool candidates at all", () => {
  // Ten unrelated tools steer a decision more than none do: drive.file_metadata, course.*, github.*
  // came back for a message about a boiler, with route.source = "none".
  const tools = [{ name: "drive.file_metadata" }, { name: "course.list" }, { name: "github.repo" }];
  const calls: string[] = [];
  const fakeMatch = (_m: string, all: ReadonlyArray<{ name: string }>, _k: number) => {
    calls.push("matched");
    return all.map((tool) => ({ name: tool.name }));
  };
  assertEquals(schemaToolsFor("بتكلم صاحب الشقة عن البويلر", tools, "none", 10, fakeMatch), []);
  assertEquals(calls.length, 0, "the matcher ran on a message no route matched");
  assertEquals(schemaToolsFor("ابعت ايميل", tools, "skills", 10, fakeMatch).map((t) => t.name), ["drive.file_metadata", "course.list", "github.repo"]);
  assertEquals(calls.length, 1);
});

Deno.test("a turn that asked for one thing and had it refused is answered with the gate's sentence", () => {
  const refusal = refusedOnlyAskedCapability(["media.image_generate"], [blockedImage]);
  assertEquals(refusal.refused, true);
  assertEquals(refusal.sentence, blockedImage.insteadAr);
  assertEquals(refusal.code, "no_image_provider");
});

Deno.test("a turn with other work left keeps its planner", () => {
  // One of the two asked skills is still available, so nothing is decided here.
  const refusal = refusedOnlyAskedCapability(["media.image_generate", "document.word"], [blockedImage]);
  assertEquals(refusal.refused, false);
  // A turn that asked for nothing in particular is never answered by the gate.
  assertEquals(refusedOnlyAskedCapability([], [blockedImage]).refused, false);
  // A blocked tool the turn never asked for is not the turn's answer either.
  assertEquals(refusedOnlyAskedCapability(["document.word"], [blockedImage]).refused, false);
});
