// supabase/functions/_shared/task_request_key_test.ts
import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { taskRequestKey } from "./task_request_key.ts";

const MESSAGE = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

Deno.test("two reminders in one message are two requests, not one", () => {
  // The flaw the reviewer found: keyed on the message alone, the second create hits the unique index,
  // gets the first row back, answers ok, and the second reminder never exists.
  const first = taskRequestKey(MESSAGE, "أشرب مياه", "minutes:10");
  const second = taskRequestKey(MESSAGE, "أذاكر", "minutes:120");
  assertNotEquals(first, second, "two different reminders in one message collapsed into one request");
});

Deno.test("the same reminder in the same message is the same request, however often it is retried", () => {
  const once = taskRequestKey(MESSAGE, "أشرب مياه", "minutes:10");
  const again = taskRequestKey(MESSAGE, "  أشرب   مياه ", "minutes:10");
  assertEquals(once, again, "a retried delivery of the same reminder made a second request");
});

Deno.test("the same words asked for another time are a different request", () => {
  assertNotEquals(
    taskRequestKey(MESSAGE, "أشرب مياه", "minutes:10"),
    taskRequestKey(MESSAGE, "أشرب مياه", "minutes:60"),
    "the same reminder asked for a second time at another hour collapsed into the first",
  );
});

Deno.test("no message id means no key, and the writer keeps its old behaviour", () => {
  assertEquals(taskRequestKey(null, "أشرب مياه", "minutes:10"), null);
  assertEquals(taskRequestKey("", "أشرب مياه", "minutes:10"), null);
});
