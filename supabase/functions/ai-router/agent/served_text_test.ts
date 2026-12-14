import { shouldReadServedText } from "./served_text.ts";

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
