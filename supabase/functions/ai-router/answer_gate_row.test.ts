import { answerGateRow } from "./answer_gate_row.ts";

const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };

Deno.test("the gate row keeps the verdict and never the text it withheld", async () => {
  const leaky = "تمام يا سيدي، التوكن هو ghp_ABC123SECRETVALUE وده العنوان 12 شارع كذا.";
  const served = "معلش، مش هقدر أبعت الحاجة دي.";
  const row = await answerGateRow("content_guard", leaky, served, "identifiers=token:github", "req-1");
  const rowText = `${row.args}\n${row.result}`;
  assert(row.tool_name === "answer_gate:content_guard", "the gate name is not in the row");
  assert(!rowText.includes("ghp_ABC123SECRETVALUE"), "the withheld credential was written into the row");
  assert(!rowText.includes("12 شارع كذا"), "the withheld address was written into the row");
  assert(rowText.includes("identifiers=token:github"), "the reason was dropped");
  assert(rowText.includes(`"before_chars":${leaky.length}`), "the row does not say how much text it saw");
  assert(rowText.includes(`"changed":true`), "the row does not say the answer was changed");
});

Deno.test("the hash identifies the answer without copying it, and two different answers differ", async () => {
  const one = "سعر الدولار النهاردة من البنك المركزي 52.49 جنيه، وده آخر تحديث مسجل عندي.";
  const two = "سعر اليورو النهاردة من البنك المركزي 56.10 جنيه، وده آخر تحديث مسجل عندي.";
  const a = await answerGateRow("freshness_no_todays_row", one, "سعر 52.49", "newest=2026-12-10", "r");
  const b = await answerGateRow("freshness_no_todays_row", one, "سعر 52.49", "newest=2026-12-10", "r");
  const c = await answerGateRow("freshness_no_todays_row", two, "حاجة", "newest=2026-12-10", "r");
  const hashOf = (row: { args: string }) => JSON.parse(row.args).before_sha256 as string;
  assert(hashOf(a) === hashOf(b), "the same answer hashed differently");
  assert(hashOf(a) !== hashOf(c), "two different answers hashed the same");
});

Deno.test("a short reply gets no digest, because its hash is the reply", async () => {
  const token = "ghp_ABC123SECRET"; // 16 characters, and every candidate is worth trying
  const row = await answerGateRow("content_guard", token, "معلش، مش هقدر أبعت الحاجة دي.", "identifiers=token:github", "req-2");
  const text = `${row.args}\n${row.result}`;
  assert(JSON.parse(row.args).before_sha256 === null, "a short reply was hashed: its hash is the reply");
  assert(text.includes(`"before_chars":${token.length}`), "the row lost the length that identifies it");
  // A reply long enough to be unique still carries the digest that finds it in suly_messages.
  const long = "سعر الدولار النهاردة من البنك المركزي 52.49 جنيه، وده آخر تحديث مسجل عندي.";
  const longRow = await answerGateRow("freshness_no_todays_row", long, long, "rows=0", "req-3");
  assert(JSON.parse(longRow.args).before_sha256 !== null, "a long reply lost its digest");
});
