// The envelope guard: a decision is parsed before it is an answer, and never served as one.
//
// The first case is not invented. It is the exact reply a probe turn served to chat on 15 Dec
// 03:15 EET, character for character, including the escaped newline - the failure this file exists
// to make impossible.
import { assertEquals } from "jsr:@std/assert";
import { readDecisionEnvelope, withoutDecisionEnvelope } from "./decision_envelope.ts";

const REFUSAL = "معلش، الرد اتقطع من عندي. عيد السؤال وأنا أجاوبك.";

/** The exact answer sentence 3 served: a respond envelope, escaped newline and all. */
const SERVED_ENVELOPE =
  '{"action":"respond","answer":"ملقيتش حاجة أقدر ألخصها عن خطة ٢٠٢٧ - البحث رجع فاضي، فمش هخترع كلام من دماغي.\\nلو الخطة عندك في ملف أو إيميل أو لينك، ابعتهولي وأجيبلك ملخصه."}';

Deno.test("the envelope that reached chat is read as an answer, and its text is the answer field", () => {
  const read = readDecisionEnvelope(SERVED_ENVELOPE);
  assertEquals(read.kind, "answer");
  if (read.kind !== "answer") throw new Error("unreachable");
  // The words, not the object: no action key, no braces, and the escaped newline is a real one.
  assertEquals(read.text.includes('"action"'), false, "the served text still carries the envelope");
  assertEquals(read.text.startsWith("ملقيتش حاجة أقدر ألخصها"), true, read.text);
  assertEquals(read.text.includes("\n"), true, "the escaped newline must become a line break");
  assertEquals(read.text.endsWith("وأجيبلك ملخصه."), true, read.text);
});

Deno.test("an envelope written with \\u escapes decodes to the same words", () => {
  const escaped = '{"action":"respond","answer":"\\u0645\\u0644\\u0642\\u064a\\u062a\\u0634 \\u062d\\u0627\\u062c\\u0629"}';
  const read = readDecisionEnvelope(escaped);
  assertEquals(read.kind, "answer");
  if (read.kind !== "answer") throw new Error("unreachable");
  assertEquals(read.text, "ملقيتش حاجة");
});

Deno.test("a fenced envelope is the same envelope", () => {
  const fenced = "```json\n" + SERVED_ENVELOPE + "\n```";
  const read = readDecisionEnvelope(fenced);
  assertEquals(read.kind, "answer");
});

Deno.test("a tool decision is an envelope with no answer, and the exit serves the refusal instead", () => {
  const tool = '{"action":"tool","tool":"gmail.search","input":{"query":"bank"}}';
  const read = readDecisionEnvelope(tool);
  assertEquals(read.kind, "envelope");
  if (read.kind !== "envelope") throw new Error("unreachable");
  assertEquals(read.action, "tool");
  const served = withoutDecisionEnvelope(tool, REFUSAL);
  assertEquals(served, REFUSAL);
  assertEquals(served.includes("gmail.search"), false, "a tool call reached the text");
});

Deno.test("a respond envelope with no answer string is refused, not served as an object", () => {
  const empty = '{"action":"respond","answer":"   "}';
  assertEquals(readDecisionEnvelope(empty).kind, "envelope");
  assertEquals(withoutDecisionEnvelope(empty, REFUSAL), REFUSAL);
});

Deno.test("his JSON with a decision-shaped action key is his data, not an envelope", () => {
  // The false positive the reviewer found: an action string outside the decision's three actions.
  const hisObject = '{"action":"like","text":"hi"}';
  assertEquals(readDecisionEnvelope(hisObject).kind, "none");
  assertEquals(withoutDecisionEnvelope(hisObject, REFUSAL), hisObject);
  const hisTool = '{"action":"open","tool":"door"}';
  assertEquals(readDecisionEnvelope(hisTool).kind, "none");
  assertEquals(withoutDecisionEnvelope(hisTool, REFUSAL), hisTool);
});

Deno.test("his own JSON is not an envelope and is never rewritten", () => {
  // A file he asked to see. It has an action key and other keys of its own, so it is his data.
  const hisFile = '{"action":"deploy","target":"prod","owner":"eslam","steps":["build","push"]}';
  assertEquals(readDecisionEnvelope(hisFile).kind, "none");
  assertEquals(withoutDecisionEnvelope(hisFile, REFUSAL), hisFile);
});

Deno.test("prose with braces in it, an array, and a broken object are all just text", () => {
  const prose = "الخطة بتاعتك فيها {ميزانية} و{مواعيد}، وكلها مكتوبة عندك في الدرايف.";
  assertEquals(readDecisionEnvelope(prose).kind, "none");
  assertEquals(withoutDecisionEnvelope(prose, REFUSAL), prose);
  const array = '[{"action":"respond","answer":"x"}]';
  assertEquals(readDecisionEnvelope(array).kind, "none");
  const broken = '{"action":"respond","answer":';
  assertEquals(readDecisionEnvelope(broken).kind, "none");
  assertEquals(readDecisionEnvelope("").kind, "none");
});

Deno.test("the planner asks before it accepts a native reply as prose, and the exit asks again", async () => {
  const index = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  // The exit: every jsonResponse body passes through withoutForeignLinks, so the wall lives there.
  const exitAt = index.indexOf("function withoutForeignLinks");
  if (exitAt < 0) throw new Error("withoutForeignLinks is gone; the exit wall has no home");
  // The anchor is the exit's own call, not any call in the region: the stream exit below it carries
  // the same rule, so a loose check here stayed green when the exit's wall was deleted (proved by
  // planting exactly that deletion).
  const exitEnd = index.indexOf("function jsonResponse", exitAt);
  if (exitEnd < 0) throw new Error("jsonResponse is gone; the exit's boundary cannot be read");
  const exit = index.slice(exitAt, exitEnd);
  if (!exit.includes("withoutDecisionEnvelope(prepared,")) throw new Error("the exit no longer strips a decision envelope");
  // The planner: a native reply that is an envelope is a decision, not an answer.
  if (!index.includes("readDecisionEnvelope(nativeAnswer)")) throw new Error("the native prose path accepts an envelope as an answer");
  // And the import is real, so the two calls cannot be a comment.
  if (!index.includes('from "../_shared/decision_envelope.ts"')) throw new Error("the module is not imported");
});
