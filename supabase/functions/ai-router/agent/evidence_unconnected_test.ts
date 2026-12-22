import { boundEvidenceResult, evidenceRecord, markUnconnected } from "./evidence_state.ts";
import { deniesHeldEvidence } from "./withheld.ts";
import { verdictForDraft } from "./review_verdict.ts";
import { DRIVE_SKILLS } from "../skills/families/drive.ts";
import type { SkillContext } from "../skills/types.ts";

const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };

// The sentence a correct draft uses to report the state.
const DENIAL = "مش قادر اقرا ملفاتك دلوقتي، الحساب مش مربوط.";
const REAL = '{"ok":true,"text":"3 ملفات: كشف ديسمبر.pdf، صورة.png، ملاحظات.txt"}';
const entry = (result: string, unconnected?: boolean) => ({ tool: "drive.search", result, ...(unconnected ? { unconnected } : {}) });

Deno.test("the skill's own refusal code becomes the flag, and nothing else does", () => {
  assert(markUnconnected(entry("{}"), { ok: false, text: "x", refused: "not_connected" })?.unconnected === true, "not_connected did not mark the entry");
  assert(markUnconnected(entry("{}"), { ok: false, text: "x", refused: "no_connection_service" })?.unconnected === true, "no_connection_service did not mark the entry");
  assert(markUnconnected(entry("{}"), { ok: true, text: REAL })?.unconnected !== true, "a successful result was marked unconnected");
  assert(markUnconnected(entry("{}"), "not connected at all")?.unconnected !== true, "a bare sentence was marked unconnected");
  assert(markUnconnected(null, { refused: "not_connected" }) === null, "a missing entry was not passed through");
});

Deno.test("(a) and (d) the real drive skill with no connected account: its refusal is the marker, and the true sentence is served", async () => {
  const spec = DRIVE_SKILLS.find((skill) => skill.id === "drive.search");
  assert(!!spec && !!spec.run, "drive.search has no runner");
  // The real context the turn would hand a skill. `supabase: null` is the tree's own shape for a test
  // context (skills/families/site_test.ts), and it is what makes the real skill take its real refusal
  // path: no connected account, so it answers with its own sentence and its own `refused` code.
  const ctx = { supabase: null, userId: "user-1" } as unknown as SkillContext;
  const answer = await spec!.run!({ query: "كشف" }, ctx);
  assert((answer as { refused?: string }).refused === "not_connected", "the real skill did not answer with the not_connected code");
  const record = evidenceRecord(answer);
  const bounded = boundEvidenceResult("drive.search", record, 0, 4000);
  const marked = markUnconnected(bounded.entry, answer);
  assert(marked?.unconnected === true, "the real refusal did not reach the evidence entry as a flag");
  assert(deniesHeldEvidence(DENIAL, [marked!], { connected: false }) === false, "the correct denial was still withheld (flag path)");
  // A caller that carries only the serialized record - the reviewer's prompt, a probe, a stored row -
  // reads the same fact, because the record carries the field.
  assert(deniesHeldEvidence(DENIAL, [entry(record)], { connected: false }) === false, "the correct denial was still withheld (record path)");
  // (d) No state at all: the old behaviour stands, so the refusal still counts as coverage.
  assert(deniesHeldEvidence(DENIAL, [entry(record)]) === true, "a refusal record stopped counting as coverage with no account state");
});

Deno.test("(b) a connected account that returned data: the same sentence is withheld", () => {
  assert(deniesHeldEvidence(DENIAL, [entry(REAL)], { connected: true }) === true, "the denial over held data was served");
  assert(deniesHeldEvidence(DENIAL, [entry(REAL)], { connected: false }) === true, "a real result stopped being coverage");
});

Deno.test("(c) prose is not the marker: a result that says «مش مربوط» without the code is still data", () => {
  const proseOnly = JSON.stringify({ ok: true, text: "الحساب مش مربوط عند المزوّد بس الملفات راجعة: 3 ملفات" });
  assert(deniesHeldEvidence(DENIAL, [entry(proseOnly)], { connected: false }) === true, "prose was matched as the marker again");
});

Deno.test("C7 on a draft the code wrote is approved, and every other criterion keeps its own verdict", () => {
  assert(verdictForDraft("C7", { codeComposed: true }, "retry") === "approved", "C7 on a code draft fell back to the reviewer's retry");
  assert(verdictForDraft("C7", { codeComposed: false }, "retry") === "retry", "C7 on a model draft stopped being retry");
  assert(verdictForDraft("C3", { codeComposed: true }, "approved") === "rejected", "C3 on a code draft stopped being rejected");
  assert(verdictForDraft(null, { codeComposed: true }, "retry") === "retry", "an unnamed criterion stopped taking the reviewer's verdict");
});
