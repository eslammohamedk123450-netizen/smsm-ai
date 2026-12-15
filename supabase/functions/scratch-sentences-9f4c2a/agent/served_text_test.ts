import { servedDeterministicText, shouldReadServedText } from "./served_text.ts";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a completed request with a message row and no text reads the text back", () => {
  check(shouldReadServedText("completed", "m-1", null), "a completed request with a served message and no text did not read it back");
  check(shouldReadServedText("completed", "m-1", ""), "an empty served text was treated as the answer");
});

Deno.test("a request that already carries its text is not read again", () => {
  check(!shouldReadServedText("completed", "m-1", "اهلا بيك"), "a request that already had its text asked for another read");
});

Deno.test("nothing is read for a turn that served nothing", () => {
  check(!shouldReadServedText("failed", null, null), "a failed request with no message asked for a read");
  check(!shouldReadServedText("cancelled", "m-1", null), "a cancelled request asked for a read");
  check(!shouldReadServedText("completed", null, null), "a completed request with no message asked for a read");
});

Deno.test("a deterministic answer is written down as the person reads it, not as it was composed", () => {
  // 14 Dec, turn f9e120fd: the image branch composed «اتفضل الصورة» with our own signed storage URL,
  // the message row was written with that text, the exit filter then turned the answer into
  // «ما اتنفذش», and the request row kept the version he never saw. The picture was in his library.
  const picture = "اتفضل الصورة 🖼️\n\n![الصورة](https://abcdefgh.supabase.co/storage/v1/object/sign/suly-media/u1/x.png?token=abc)";
  check(servedDeterministicText(picture) === picture, "a picture answer is served whole, URL and all");

  const composed = "معلش، الأداة رجعت فاضية. فتّشت في درايف ومفيش فيه ملفات بالاسم ده.";
  check(
    servedDeterministicText(composed) === "فتّشت في درايف ومفيش فيه ملفات بالاسم ده.",
    "the row must carry the sentence the person reads",
  );
});
