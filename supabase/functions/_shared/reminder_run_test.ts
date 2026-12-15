import { reminderLine, reminderRunOutcome } from "./reminder_run.ts";

Deno.test("a reminder is its title, on one line", () => {
  if (reminderLine("أتصل بأمي") !== "تذكير: أتصل بأمي") throw new Error("the title must carry the prefix");
  if (reminderLine("  أشرب   مياه ") !== "تذكير: أشرب مياه") throw new Error("whitespace must be collapsed");
  if (reminderLine("") !== "تذكير") throw new Error("an empty title is still one honest line");
});

Deno.test("one event produces one string, three times", () => {
  const outcome = reminderRunOutcome("أتصل بأمي");
  if (outcome.summary !== outcome.delivered) throw new Error("the run summary and the delivered text must be equal");
  if (outcome.delivered !== outcome.response) throw new Error("the job result must carry the delivered text");
  if (outcome.summary !== "تذكير: أتصل بأمي") throw new Error("and it must be the reminder line");
});
