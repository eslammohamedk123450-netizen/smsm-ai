import { guardAvailabilityClaims, notYetAvailableReply } from "./availability_claim.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// The 15 Dec turn, on an account with nothing connected.
const OBSERVED =
  "أيوه، عيلة درايف اتفتحت ويبقى متاح دلوقتي: البحث في الملفات، قراءة محتواها، وتنزيلها. تحب أدور على حاجة معينة؟";

Deno.test("a family that never ran is not described as available", () => {
  const out = guardAvailabilityClaims(OBSERVED, new Set());
  check(out.changed, "the claim was not removed");
  check(!out.text.includes("متاح دلوقتي"), "the availability claim survived");
  check(out.text.includes("مفتوحة عندي"), "the honest sentence is served instead");
  check(out.text.includes("تحب أدور"), "the rest of the answer stays");
  check(out.removed.length === 1, "one sentence was removed");
});

Deno.test("a family that did run may be described", () => {
  const ran = new Set(["drive"]);
  const out = guardAvailabilityClaims(OBSERVED, ran);
  check(!out.changed, "a completed drive step must not be guarded");
  check(out.text === OBSERVED, "the answer is untouched");
});

Deno.test("a denial is not a claim", () => {
  const text = "درايف مش متاح دلوقتي لأن الحساب مش متوصل.";
  const out = guardAvailabilityClaims(text, new Set());
  check(!out.changed, "a denial must not be removed");
});

Deno.test("an answer with no family in it is untouched", () => {
  const text = "النهاردة الجو حر، خد بالك من الشمس.";
  const out = guardAvailabilityClaims(text, new Set());
  check(!out.changed, "nothing to guard");
});

Deno.test("the honest sentence names the family it is about", () => {
  check(notYetAvailableReply("drive").includes("درايف"), "drive is named");
  check(notYetAvailableReply("gmail").includes("جيميل"), "gmail is named");
});
