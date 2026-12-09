// The gate's own tests. They are named "gate: ..." rather than after a skill, and the runner treats
// a failure here as "no skill can be trusted this run": a broken gate that reports green is worse
// than no gate at all.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sha256Hex, skillIdOfName, specFingerprint } from "../gate.ts";
import type { SkillSpec } from "../types.ts";

Deno.test("gate: sha256 matches the published test vectors", () => {
  assertEquals(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assertEquals(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assertEquals(
    sha256Hex("a".repeat(1000)),
    "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
  );
});

Deno.test("gate: a test name resolves to the skill it proves", () => {
  const ids = ["document.word", "document.excel", "writing.translate"];
  assertEquals(skillIdOfName("document.word: builds a real docx", ids), "document.word");
  assertEquals(skillIdOfName("writing.translate: refuses empty text", ids), "writing.translate");
  assertEquals(skillIdOfName("document.words: not a skill", ids), null);
  assertEquals(skillIdOfName("some unrelated test", ids), null);
});

Deno.test("gate: the fingerprint moves when the skill's code moves", () => {
  const base: SkillSpec = {
    id: "demo.skill",
    title: "عرض",
    family: "demo",
    description: "وصف طويل بما يكفي لكي يمر فحص التسجيل في السجل.",
    runner: "docgen",
    effect: "read",
    props: {},
    required: [],
    source: "test",
    status: "ported",
    run: async () => ({ ok: true, text: "أ" }),
  };
  const same: SkillSpec = { ...base, run: async () => ({ ok: true, text: "أ" }) };
  const changed: SkillSpec = { ...base, run: async () => ({ ok: true, text: "ب" }) };
  const tests = ["demo.skill: returns a"];
  assertEquals(specFingerprint(base, tests), specFingerprint(same, tests));
  assertEquals(specFingerprint(base, tests) === specFingerprint(changed, tests), false);
  assertEquals(specFingerprint(base, tests) === specFingerprint(base, ["demo.skill: other"]), false);
});
