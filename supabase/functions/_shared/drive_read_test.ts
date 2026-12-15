import { driveReadTool, DRIVE_UNAVAILABLE } from "./drive_read.ts";

const ctx = { userId: "u-1", conversationId: null, surface: null, toolTexts: [] };

Deno.test("a calendar read answers with how many it actually looked at", async () => {
  const tool = driveReadTool({
    read: async () => ({ ok: true, toolSlug: "GOOGLEDRIVE_FIND_FILE", result: { items: [] }, observed: 3 }),
  });
  const result = await tool.run({ query: "تقرير الشهر" }, ctx);
  if (!result.ok) throw new Error("a working read must succeed");
  if (!String(result.sentence ?? "").includes("3")) throw new Error("the sentence must carry the count");
  if (result.fields?.observed !== 3) throw new Error("the row must carry the count in full");
});

Deno.test("each way of not reading says its own fact", async () => {
  const cases: Array<[keyof typeof DRIVE_UNAVAILABLE, string]> = [
    ["not_connected", "مفيش حساب درايف مربوط"],
    ["account_not_active", "مش شغال دلوقتي"],
    ["unreadable", "مش هخمّن"],
    ["more_than_one_account", "أكتر من حساب"],
  ];
  for (const [unavailable, phrase] of cases) {
    const tool = driveReadTool({ read: async () => ({ ok: false, unavailable }) });
    const result = await tool.run({ query: "ملفاتي" }, ctx);
    if (result.ok) throw new Error(`${unavailable} must not read`);
    if (!String(result.sentence ?? "").includes(phrase)) throw new Error(`${unavailable} says the wrong thing: ${String(result.sentence)}`);
    if (result.code !== unavailable) throw new Error(`${unavailable} lost its code`);
  }
});

Deno.test("a read that throws is unreadable, never an empty drive", async () => {
  const tool = driveReadTool({ read: async () => { throw new Error("boom"); } });
  const result = await tool.run({ query: "ملفاتي" }, ctx);
  if (result.ok) throw new Error("a thrown read is not a success");
  if (result.code !== "unreadable") throw new Error(`expected unreadable, got ${String(result.code)}`);
});

Deno.test("an empty query is a failed step, not a search for everything", async () => {
  const tool = driveReadTool({ read: async () => ({ ok: true, toolSlug: "x", result: {}, observed: 0 }) });
  const result = await tool.run({ query: "  " }, ctx);
  if (result.ok) throw new Error("an empty query must not read");
  if (result.code !== "empty_query") throw new Error("wrong code for an empty query");
});
