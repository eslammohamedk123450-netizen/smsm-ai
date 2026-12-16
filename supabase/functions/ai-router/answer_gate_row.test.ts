import { answerGateRow, ANSWER_GATE_KEY_ENV } from "./answer_gate_row.ts";

const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };

const LONG = "سعر الدولار النهاردة من البنك المركزي 52.49 جنيه، وده آخر تحديث مسجل عندي من الصفحة.";

Deno.test("the gate row keeps the verdict and never the text it withheld", async () => {
  Deno.env.set(ANSWER_GATE_KEY_ENV, "test-key-1");
  const leaky = `تمام يا سيدي، التوكن هو ghp_ABC123SECRETVALUE وده العنوان 12 شارع كذا. ${LONG}`;
  const served = "معلش، مش هقدر أبعت الحاجة دي.";
  const row = await answerGateRow("content_guard", leaky, served, "identifiers=token:github", "req-1");
  const rowText = `${row.args}\n${row.result}`;
  assert(row.tool_name === "answer_gate:content_guard", "the gate name is not in the row");
  assert(!rowText.includes("ghp_ABC123SECRETVALUE"), "the withheld credential was written into the row");
  assert(!rowText.includes("12 شارع كذا"), "the withheld address was written into the row");
  assert(rowText.includes("identifiers=token:github"), "the reason was dropped");
  assert(rowText.includes(`"before_chars":${leaky.length}`), "the row does not say how much text it saw");
  assert(rowText.includes(`"changed":true`), "the row does not say the answer was changed");
  assert(rowText.includes(`"digest_key":"${ANSWER_GATE_KEY_ENV}"`), "the row does not name the key it used");
  assert(!rowText.includes("test-key-1"), "the key value was written into the row");
});

Deno.test("the digest identifies the answer, differs between answers, and needs the key", async () => {
  Deno.env.set(ANSWER_GATE_KEY_ENV, "test-key-1");
  const two = "سعر اليورو النهاردة من البنك المركزي 56.10 جنيه، وده آخر تحديث مسجل عندي من الصفحة.";
  const a = await answerGateRow("freshness_no_todays_row", LONG, LONG, "rows=0", "r");
  const b = await answerGateRow("freshness_no_todays_row", LONG, LONG, "rows=0", "r");
  const c = await answerGateRow("freshness_no_todays_row", two, two, "rows=0", "r");
  const digestOf = (row: { args: string }) => JSON.parse(row.args).before_digest as string | null;
  assert(digestOf(a) !== null && digestOf(a) === digestOf(b), "the same answer did not hash the same");
  assert(digestOf(a) !== digestOf(c), "two different answers hashed the same");
  // A different key gives a different digest: this is what makes an offline count useless.
  Deno.env.set(ANSWER_GATE_KEY_ENV, "test-key-2");
  const other = await answerGateRow("freshness_no_todays_row", LONG, LONG, "rows=0", "r");
  assert(digestOf(other) !== digestOf(a), "the digest does not depend on the key");
  // No key, no digest - never a plain hash as a fallback.
  Deno.env.delete(ANSWER_GATE_KEY_ENV);
  const keyless = await answerGateRow("freshness_no_todays_row", LONG, LONG, "rows=0", "r");
  assert(digestOf(keyless) === null, "a missing key produced a digest anyway");
});

Deno.test("a short reply gets no digest, because its hash is the reply", async () => {
  Deno.env.set(ANSWER_GATE_KEY_ENV, "test-key-1");
  const token = "ghp_ABC123SECRET"; // 16 characters, and every candidate is worth trying
  const row = await answerGateRow("content_guard", token, "معلش، مش هقدر أبعت الحاجة دي.", "identifiers=token:github", "req-2");
  assert(JSON.parse(row.args).before_digest === null, "a short reply was hashed: its hash is the reply");
  assert(JSON.parse(row.args).before_chars === token.length, "the row lost the length that identifies it");
  // A reply long enough to be unique still carries the digest that finds it in suly_messages.
  const longRow = await answerGateRow("freshness_no_todays_row", LONG, LONG, "rows=0", "req-3");
  assert(JSON.parse(longRow.args).before_digest !== null, "a long reply lost its digest");
});
