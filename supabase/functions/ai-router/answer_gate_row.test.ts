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
  const a = await answerGateRow("freshness_no_todays_row", "سعر النهاردة 52.49", "سعر 52.49", "newest=2026-12-10", "r");
  const b = await answerGateRow("freshness_no_todays_row", "سعر النهاردة 52.49", "سعر 52.49", "newest=2026-12-10", "r");
  const c = await answerGateRow("freshness_no_todays_row", "حاجة تانية خالص", "حاجة", "newest=2026-12-10", "r");
  const hashOf = (row: { args: string }) => JSON.parse(row.args).before_sha256 as string;
  assert(hashOf(a) === hashOf(b), "the same answer hashed differently");
  assert(hashOf(a) !== hashOf(c), "two different answers hashed the same");
});
