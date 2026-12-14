import { requestTextForRecord, REQUEST_TEXT_LIMIT } from "./request_text.ts";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("the question is kept", () => {
  check(requestTextForRecord("اكتبلي ٣ سطور عن الشغل") === "اكتبلي ٣ سطور عن الشغل", "the question was dropped from the request record");
});

Deno.test("nothing is kept when there is no question", () => {
  check(requestTextForRecord("") === null, "an empty question was kept");
  check(requestTextForRecord("   ") === null, "a blank question was kept");
  check(requestTextForRecord(null) === null, "a null question was kept");
});

Deno.test("a long question is capped, not dropped", () => {
  const kept = requestTextForRecord("ا".repeat(REQUEST_TEXT_LIMIT + 500));
  check(kept !== null && kept.length === REQUEST_TEXT_LIMIT, "a long question was not capped at the limit");
});
