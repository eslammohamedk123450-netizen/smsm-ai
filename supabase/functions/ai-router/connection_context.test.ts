// The connection line in the turn's context. What is proven here: a connected app reads as
// connected, a failed read says "unknown" and never "not connected", the answer is cached for a
// minute per account, and one person's cache is never another person's answer.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { appAskIn, clearConnectionCache, connectionBlock, connectionContextFor, connectionFocusLine, connectionSnapshotFor, servicesNamedIn } from "./connection_context.ts";

Deno.test("a connected app reads as connected and an unconnected one as unconnected", () => {
  const block = connectionBlock({ gmail: { connected: true }, googledrive: { connected: false } });
  assert(block.includes("Gmail: موصول ✓"), block);
  assert(block.includes("Google Drive: مش موصول ✗"), block);
  assert(block.includes("Google Calendar: مش معروف"), "an app we did not read is unknown, not absent");
});

Deno.test("a failed read says unknown, and never claims the account has nothing connected", () => {
  const block = connectionBlock(null);
  assert(block.includes("مش قادر أتأكد"), block);
  assert(!block.includes("مش موصول"), "a broken read must not read as 'nothing is connected'");
});

Deno.test("the answer is cached for a minute per account, and a fresh one is read again", async () => {
  clearConnectionCache();
  let reads = 0;
  const clock = { value: 1_000_000 };
  const options = {
    userId: "user-1",
    readState: async () => {
      reads += 1;
      return { gmail: { connected: true } };
    },
    now: () => clock.value,
    ttlMs: 60_000,
  };

  await connectionContextFor(options);
  await connectionContextFor(options);
  assertEquals(reads, 1, "two turns inside a minute cost one provider call");

  clock.value += 61_000;
  await connectionContextFor(options);
  assertEquals(reads, 2, "after the minute it is read again");
});

Deno.test("one person's cached answer is never handed to another person", async () => {
  clearConnectionCache();
  const seen: string[] = [];
  const read = (userId: string) => async () => {
    seen.push(userId);
    return { gmail: { connected: userId === "user-a" } };
  };
  const a = await connectionContextFor({ userId: "user-a", readState: read("user-a") });
  const b = await connectionContextFor({ userId: "user-b", readState: read("user-b") });
  assert(a.includes("Gmail: موصول ✓"), a);
  assert(b.includes("Gmail: مش موصول ✗"), b);
  assertEquals(seen, ["user-a", "user-b"]);
});

Deno.test("a failed read is not remembered: the next turn asks again", async () => {
  clearConnectionCache();
  let reads = 0;
  const options = {
    userId: "user-c",
    readState: async () => {
      reads += 1;
      if (reads === 1) throw new Error("provider down");
      return { gmail: { connected: true } };
    },
  };
  const first = await connectionContextFor(options);
  assert(first.includes("مش قادر أتأكد"), first);
  const second = await connectionContextFor(options);
  assert(second.includes("Gmail: موصول ✓"), "the retry gets the real answer");
  assertEquals(reads, 2);
});

Deno.test("an app we could not read is never handed to the model as not connected", () => {
  const block = connectionBlock({ gmail: { connected: true } });
  assert(block.includes("Google Drive: مش معروف"), block);
  assert(block.includes("«مش معروف» مش معناها «مش موصول»"), "the block must name the difference for an app it did not read");
});

Deno.test("an unread state forbids both claims and forbids a connect link", () => {
  // 15 Dec, free_race, no connection read in either turn: «جوجلكالندر مش موصول» for a calendar that is
  // connected, and «سبوتيفاي مش موصول» for a service nobody read. Both offered a connect link. An
  // unknown state must not become a claim, and must not send him to fix something that is not broken.
  const line = connectionBlock(null);
  assert(line.includes("مش قادر أتأكد"), "the unknown is stated");
  assert(line.includes("متقولش إن مفيش اتصال"), "no not-connected claim without a read");
  assert(line.includes("ولا إن فيه اتصال"), "and no connected claim either");
  assert(line.includes("متبعتش لينك ربط"), "and no connect link unless the state said not connected");
});

Deno.test("the app the person named is the subject, and nothing he named is suppressed", () => {
  // 16 Dec, v473: «اربطلي جوجل درايف» was answered about Gmail, with the two services joined in one
  // sentence. The block lists every app, so the first line was answered instead of the question.
  const named = servicesNamedIn("اربطلي جوجل درايف");
  assertEquals(named.map((entry) => entry.key), ["googledrive"]);
  const line = connectionFocusLine("اربطلي جوجل درايف");
  assert(line.includes("Google Drive"), line);
  assert(!line.includes("Gmail"), `the focus line names the other service: ${line}`);
  // And it forbids nothing that was not named: the first version said «متقوليش اسم تطبيق تاني», and
  // «وصلني إيميل فيه ملف، حطه على نوشن» named Notion - outside the four - so the line silenced a
  // service the person had just asked for.
  assert(!line.includes("متقوليش اسم تطبيق"), `the line still forbids an unnamed app: ${line}`);
  assert(line.includes("فمتلغيهوش"), line);
  assert(line.includes("أكتر من لينك ربط واحد"), "the one-link rule is gone");
  const notion = connectionFocusLine("وصلني إيميل فيه ملف، حطه على نوشن");
  assert(!notion.includes("متقوليش اسم تطبيق"), notion);
});

Deno.test("a message that only mentions mail gets no line at all", () => {
  // «اكتبلي إيميل لمديري» mentions mail and asks for nothing from the mailbox. The line exists to stop
  // the wrong app being answered about, not to announce an app on every mention.
  assertEquals(connectionFocusLine("اكتبلي إيميل لمديري"), "");
  assertEquals(connectionFocusLine("عايز أرتب تقويم يومي"), "");
  assertEquals(connectionFocusLine("فين مواعيد القطر؟"), "");
  // The ask itself still fires.
  assert(connectionFocusLine("شوفي إيميل سامي").includes("Gmail"));
});

Deno.test("a question about mail is about Gmail, and a question about two apps names both", () => {
  assertEquals(servicesNamedIn("وصلي ايه في الجيميل؟").map((entry) => entry.key), ["gmail"]);
  assertEquals(servicesNamedIn("اربطلي الكالندر والدرايف").map((entry) => entry.key), ["googlecalendar", "googledrive"]);
  assertEquals(connectionFocusLine("عامل ايه النهاردة؟"), "");
});

Deno.test("the focus line is per message, and the cached state is not", async () => {
  const state = { gmail: { connected: false }, googledrive: { connected: false } };
  const first = await connectionContextFor({
    userId: "u-focus",
    message: "اربطلي جوجل درايف",
    readState: () => Promise.resolve(state),
  });
  const second = await connectionContextFor({
    userId: "u-focus",
    message: "وصلي ايه في الجيميل؟",
    readState: () => Promise.reject(new Error("must not be read again inside the ttl")),
  });
  assert(first.includes("الطلب ده فيه Google Drive"), first);
  assert(second.includes("الطلب ده فيه Gmail"), "the second turn kept the first turn's subject");
  assert(!second.includes("Google Drive."), second);
});

Deno.test("the block never tells her to send a link that may not exist", () => {
  // v478: the line said «ولو محتاج تطبيق مش موصول ابعتله لينك الربط» and the model wrote the promise
  // with nothing after it. A link sentence is allowed only when a link is in the row.
  const block = connectionBlock({ googledrive: { connected: false } });
  assertEquals(block.includes("ابعتله لينك الربط"), false, block);
  assert(block.includes("ولو مفيش لينك"), block);
  assert(block.includes("متكتبيش «الرابط التالي»"), block);
  const unknown = connectionBlock(null);
  assert(unknown.includes("لينك الربط") === false, unknown);
});

Deno.test("the snapshot returns the state the block was built from", async () => {
  // The mint in the router uses this state: reading the cache separately could mint a link for an app
  // the person connected a second ago.
  const state = { googledrive: { connected: false } };
  const snapshot = await connectionSnapshotFor({
    userId: "u-snapshot",
    message: "اربطلي جوجل درايف",
    readState: () => Promise.resolve(state),
  });
  assertEquals(snapshot.state, state);
  assert(snapshot.block.includes("الطلب ده فيه Google Drive"), snapshot.block);
  const again = await connectionSnapshotFor({
    userId: "u-snapshot",
    message: "اكتبلي إيميل لمديري",
    readState: () => Promise.reject(new Error("cached, must not read again")),
  });
  assertEquals(again.state, state);
  assert(!again.block.includes("الطلب ده فيه"), "a mention got a focus line");
});

Deno.test("a mention is not an ask, and the mint uses the same gate", () => {
  assertEquals(appAskIn("اكتبلي إيميل لمديري"), false);
  assertEquals(appAskIn("اربطلي جوجل درايف"), true);
  // The gate the focus line uses and the gate the mint uses are one function, so they cannot drift.
  assertEquals(connectionFocusLine("اكتبلي إيميل لمديري"), "");
});

Deno.test("an unread state is not a disconnected account", () => {
  // Live turn, 16 Dec: «ابعتلي آخر إيميل من بنكي» answered «Gmail مش مربوط بالحساب» with nothing read
  // behind it. The block now says what to say when the state could not be read.
  const unknown = connectionBlock(null);
  assert(unknown.includes("محتاجة تشوفي الحساب الأول"), unknown);
  assert(unknown.includes("ومتقوليش إن التطبيق مش مربوط"), unknown);
  // And a state that really was read still says what it says.
  const read = connectionBlock({ gmail: { connected: false } });
  assert(read.includes("Gmail: مش موصول ✗"), read);
});
