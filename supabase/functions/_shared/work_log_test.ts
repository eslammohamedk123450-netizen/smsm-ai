// The work-log block, tested on the exact question that failed on 13 Dec.

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert";
import { buildWorkLogBlock, cairoDayLabel, cairoDayStartIso, readWorkLog } from "./work_log.ts";

const ROWS = [
  { title: "الأبجدية ٣٠ حرف مش ٣٢", fix: "الحرف كان بيطلع فاضي لما الرقم يقع على ٣٠ أو ٣١، والكود يطلع ٥ حروف. اتصلحت في السيرفر، وثمانية أكواد جربتها طلعت ٦ حروف كلها.", created_at: "2026-12-13T17:23:00Z" },
  { title: "جوجل بقت بتسأل أي حساب", fix: "كان بيدخلك على طول بالحساب المحفوظ، ومفيش طريقة تختار حساب تاني.", created_at: "2026-12-13T17:23:00Z" },
];

Deno.test("today's fixes are in the block, newest first, as a sentence", () => {
  const block = buildWorkLogBlock(ROWS, "١٣ ديسمبر ٢٠٢٦", { isOwner: true });
  assert(block !== null, "the block was empty with rows to show");
  assert(block!.includes("الأبجدية ٣٠ حرف مش ٣٢"), block!);
  assert(block!.includes("جوجل بقت بتسأل أي حساب"), block!);
  const firstFix = block!.indexOf("الأبجدية");
  const secondFix = block!.indexOf("جوجل بقت");
  assert(firstFix < secondFix, "the order was not the order it was given");
  // The record's own columns never reach a person.
  assert(!block!.includes("commit"), block!);
  assert(!block!.includes("deploy_version"), block!);
  assert(!block!.includes("17:23"), block!);
});

Deno.test("no rows means no block, not an empty promise", () => {
  assertEquals(buildWorkLogBlock([], "١٣ ديسمبر ٢٠٢٦", { isOwner: true }), null);
  assertEquals(buildWorkLogBlock([{ title: null, fix: null, created_at: null }], "١٣ ديسمبر ٢٠٢٦", { isOwner: true }), null);
});

Deno.test("six lines at most, so a long day does not become a dump", () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ title: `إصلاح ${index}`, fix: "تفاصيل", created_at: null }));
  const block = buildWorkLogBlock(many, "١٣ ديسمبر ٢٠٢٦", { isOwner: true })!;
  const lines = block.split("\n").filter((line) => line.startsWith("- "));
  assertEquals(lines.length, 6);
});

Deno.test("today is his day in Cairo, not the server's", () => {
  // 19:23 in Cairo on 13 Dec is 17:23 UTC; the day began at 22:00 UTC on 12 Dec.
  assertEquals(cairoDayStartIso(new Date("2026-12-13T17:23:00Z")), "2026-12-12T22:00:00.000Z");
  // July is daylight time in Cairo (+3), so the day began at 21:00 UTC the evening before.
  assertEquals(cairoDayStartIso(new Date("2026-07-01T10:00:00Z")), "2026-06-30T21:00:00.000Z");
  assert(cairoDayLabel(new Date("2026-12-13T17:23:00Z")).includes("٢٠٢٦"), "the label is not in his digits");
});

Deno.test("another account's work never reaches this account's prompt", async () => {
  // The table has no owner column today. The day it does, the read must drop the other account's rows
  // and keep the project-wide ones.
  const rows = [
    { title: "إصلاح بتاعي", fix: "تفاصيل", created_at: null, user_id: "user-a" },
    { title: "إصلاح حد تاني", fix: "تفاصيل", created_at: null, user_id: "user-b" },
    { title: "إصلاح للمشروع كله", fix: "تفاصيل", created_at: null, user_id: null },
  ];
  const fake = {
    from() {
      return {
        select() { return this; },
        gte() { return this; },
        order() { return this; },
        limit() { return Promise.resolve({ data: rows, error: null }); },
      };
    },
  };
  const mine = await readWorkLog(fake, { userId: "user-a" });
  const titles = mine.map((row) => row.title);
  assertEquals(titles.includes("إصلاح بتاعي"), true);
  assertEquals(titles.includes("إصلاح للمشروع كله"), true);
  assertEquals(titles.includes("إصلاح حد تاني"), false);
  // With no account named, only the project-wide rows may show.
  const anonymous = await readWorkLog(fake, {});
  assertEquals(anonymous.map((row) => row.title), ["إصلاح للمشروع كله"]);
});

Deno.test("the work log is product news on the founder's account, and absent everywhere else", () => {
  // Measured on 17 Dec on a brand-new account (f3fc3a13): one turn about his own project, then
  // «فين وصلنا في المشروع؟» answered with «الـ Telegram شغال بالكامل... فجوة الـ2.79 ثانية قبل
  // الراوتر» - this log, read as his project, because the header said «في شغلك».
  const rows = [{ title: "الراوتر", fix: "اتصلح في آخر نسخة", created_at: "2026-12-17T08:00:00Z" }];
  // Another account: no block at all. Not shorter, not vaguer - absent.
  assertEquals(buildWorkLogBlock(rows, "١٧ ديسمبر ٢٠٢٦", { isOwner: false }), null);
  assertEquals(buildWorkLogBlock(rows, "١٧ ديسمبر ٢٠٢٦"), null, "the default is not the owner");
  // The founder: a block that says whose work it is.
  const block = buildWorkLogBlock(rows, "١٧ ديسمبر ٢٠٢٦", { isOwner: true })!;
  assertStringIncludes(block, "أخبار المنتج");
  assertStringIncludes(block, "سولينا نفسها");
  assertEquals(block.includes("في شغلك"), false, block);
});
