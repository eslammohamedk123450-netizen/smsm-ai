import { buildDailyReport, DESK_WORDS, ORDER_WORDS, REPORT_LIMIT } from "./report.ts";
import type { DayBook, DayDesk, DayOrder } from "./daybook.ts";

/**
 * The 8pm report is the day book said out loud, so these tests hold it to the
 * same object the page reads and to the two things that make a report worth
 * reading: a stopped desk says why in the reviewer's words, and a desk whose
 * start we never saw claims no duration. They also hold the report to the
 * page's own words, by reading the page.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function desk(overrides: Partial<DayDesk> = {}): DayDesk {
  return {
    id: "task_1:marketing",
    orderId: "task_1",
    companyId: "company_1",
    userId: "user_1",
    day: "2026-12-13",
    departmentKey: "marketing",
    departmentName: "التسويق",
    agentName: "سلمى",
    brief: "بريف",
    organised: "- 3 منشورات",
    did: "خطة الشهر جاهزة.",
    status: "done",
    reviewNote: null,
    reviewLine: null,
    reviewCodes: [],
    startedAt: "2026-12-13T17:00:00.000Z",
    finishedAt: "2026-12-13T17:03:00.000Z",
    durationMs: 180000,
    departmentOrder: 0,
    ...overrides,
  };
}

function order(overrides: Partial<DayOrder> = {}): DayOrder {
  return {
    id: "task_1",
    objective: "اعمل خطة تسويق للشهر الجاي",
    managerNote: "ماهر: التسويق هي المسؤولة.",
    reviewLine: null,
    openQuestion: null,
    askedTimes: 1,
    askedLine: null,
    status: "done",
    createdAt: "2026-12-13T17:00:00.000Z",
    time: "19:00",
    closedAt: "2026-12-13T17:03:00.000Z",
    openQuestion: null,
    askedTimes: 1,
    askedLine: null,
    desks: [desk()],
    ...overrides,
  };
}

function day(overrides: Partial<DayBook> = {}): DayBook {
  const orders = overrides.orders ?? [order()];
  return {
    day: "2026-12-13",
    headline: "النهاردة 1 أمر، 1 خلص.",
    counts: { orders: orders.length, done: 1, held: 0, running: 0, waiting: 0 },
    orders,
    idleDesks: [{ key: "accounts", name: "الحسابات" }],
    ...overrides,
  };
}

Deno.test("the report's headline is the page's headline, character for character", () => {
  const view = day({ headline: "النهاردة 4 أوامر، 1 خلص، 1 شغال، 1 متوقف، 1 مستني قرارك." });
  const report = buildDailyReport(view);
  assert(report.headline === view.headline, "the report has its own headline");
  assert(report.text.includes(view.headline), "the headline is not in the message");
});

Deno.test("a stopped desk says why, in the reviewer's words, not just that it stopped", () => {
  const reason = "الطلب فيه سعر والتسليم مفيهوش رقم.";
  const view = day({
    orders: [order({ status: "held", desks: [desk({ status: "held", reviewNote: reason, reviewCodes: ["missing_price"] })] })],
  });
  const report = buildDailyReport(view);
  assert(report.text.includes(reason), `the reviewer's reason is missing from the message:\n${report.text}`);
  assert(report.text.includes("المراجع:"), "the message does not say whose words these are");
  const line = report.text.split("\n").find((row) => row.includes("متوقف"));
  assert(line !== undefined && line.includes(reason), `the stopped desk line has no reason: ${line}`);
});

Deno.test("a stopped desk with no reason written says that, instead of looking like a bare status", () => {
  const view = day({ orders: [order({ status: "held", desks: [desk({ status: "held", reviewNote: null })] })] });
  const report = buildDailyReport(view);
  assert(report.text.includes("مفيش سبب متسجل"), `an empty reason passed silently:\n${report.text}`);
});

Deno.test("an order the manager is waiting on him for is named as his decision, in the manager's words", () => {
  const managerNote = "ماهر: ده شغل المبيعات، والطلب فيه سعر فمحتاج قرارك فيه.";
  const view = day({
    headline: "النهاردة 1 أمر، 1 مستني قرارك.",
    orders: [order({ status: "triage", managerNote, desks: [] })],
  });
  const report = buildDailyReport(view);
  assert(report.needsHim.length === 1, `wrong decision count: ${report.needsHim.length}`);
  assert(report.text.includes("محتاج قرارك"), "the message never asks him for the decision");
  assert(report.text.includes(managerNote), "the manager's words are not in the message");
});

Deno.test("a day with no work is one line, not empty rows", () => {
  const view = day({
    headline: "النهاردة مفيش شغل في الشركة.",
    counts: { orders: 0, done: 0, held: 0, running: 0, waiting: 0 },
    orders: [],
    idleDesks: [{ key: "accounts", name: "الحسابات" }, { key: "sales", name: "المبيعات" }],
  });
  const report = buildDailyReport(view);
  assert(report.text.includes("مفيش شغل"), "the message does not say the day was empty");
  assert(!report.text.includes("·  "), "an empty order row survived");
  assert(report.text.includes("الحسابات") && report.text.includes("المبيعات"), "the idle desks are not named");
  assert(report.text.split("\n").filter((line) => line.startsWith("- ")).length === 0, "an empty bullet survived");
});

Deno.test("a desk whose start we never saw claims no duration", () => {
  const view = day({
    orders: [order({ status: "working", desks: [desk({ status: "queued", durationMs: null, startedAt: null, finishedAt: null, did: "" })] })],
  });
  const report = buildDailyReport(view);
  assert(!/\d+ (ثانية|دقيقة)/.test(report.text), `a desk without a start got a duration:\n${report.text}`);
});

Deno.test("a desk that took three minutes reads as three minutes", () => {
  const view = day({ orders: [order({ desks: [desk({ durationMs: 180000 })] })] });
  const report = buildDailyReport(view);
  assert(report.text.includes("3 دقيقة"), `wrong duration in the message:\n${report.text}`);
});

Deno.test("the report uses the page's own words for every status", async () => {
  const html = await Deno.readTextFile(new URL("../../../../marketing/solina/company/index.html", import.meta.url));
  const block = (name: string): string => {
    const start = html.indexOf(`var ${name} = {`);
    assert(start >= 0, `the page has no ${name} table any more`);
    return html.slice(start, html.indexOf("};", start));
  };
  const pairs = (text: string): Record<string, string> => {
    const found: Record<string, string> = {};
    for (const match of text.matchAll(/(\w+):\s*\{\s*label:\s*'([^']+)'/g)) found[match[1]] = match[2];
    return found;
  };
  const pageDesk = pairs(block("DESK"));
  const pageOrder = pairs(block("STATUS"));
  for (const [key, word] of Object.entries(DESK_WORDS)) {
    assert(pageDesk[key] === word, `the page calls a desk "${pageDesk[key]}" and the report calls it "${word}"`);
  }
  for (const [key, word] of Object.entries(ORDER_WORDS)) {
    assert(pageOrder[key] === word, `the page calls an order "${pageOrder[key]}" and the report calls it "${word}"`);
  }
});

Deno.test("a department with a lead never says nobody works in it", async () => {
  const html = await Deno.readTextFile(new URL("../../../../marketing/solina/company/index.html", import.meta.url));
  // On 14 Dec the desk sheet showed كريم delivering the order and, four lines down, that nobody was
  // employed in his department. A department with an agent is staffed by that agent; the line about
  // an empty department belongs only to a department that has no agent at all.
  assert(!html.includes("مفيش حد متوظف في القسم ده لسه — القسم شغال بمسؤوله."), "the page still calls a staffed department empty");
  assert(html.includes("ومفيش حد متوظف معاه لسه"), "the page no longer names the lead the department runs on");
  const sheet = html.slice(html.indexOf("open.kind === 'desk'"), html.indexOf("open.kind === 'desk'") + 6000);
  assert(sheet.includes("department.agentName"), "the team line is not conditioned on the department having an agent");
});

Deno.test("a busy day still fits one message and never drops a reviewer's reason", () => {
  const orders = Array.from({ length: 14 }, (_, index) => {
    const reason = `سبب الرفض رقم ${index + 1}: التسليم ناقص.`;
    return order({
      id: `task_${index + 1}`,
      objective: `أمر رقم ${index + 1} بموضوع طويل شوية عن الشغل اللي مطلوب النهاردة`,
      status: index % 3 === 0 ? "held" : "done",
      desks: [
        desk({ id: `task_${index + 1}:marketing`, orderId: `task_${index + 1}`, status: index % 3 === 0 ? "held" : "done", reviewNote: index % 3 === 0 ? reason : null, did: "شغل طويل ".repeat(60) }),
        desk({ id: `task_${index + 1}:sales`, orderId: `task_${index + 1}`, departmentKey: "sales", departmentName: "المبيعات", agentName: "كريم", did: "شغل تاني ".repeat(40) }),
      ],
    });
  });
  const report = buildDailyReport(day({ orders }));
  assert(report.text.length <= REPORT_LIMIT, `the message is ${report.text.length} characters, over the limit`);
  assert(report.shortened, "a shortened report does not say it was shortened");
  const reasons = orders.flatMap((item) => item.desks.map((itemDesk) => itemDesk.reviewNote).filter((note): note is string => !!note));
  for (const reason of reasons) {
    assert(report.text.includes(reason), `a reviewer's reason was dropped to fit the message: ${reason}`);
  }
  assert(report.text.startsWith("تقرير الشركة · 2026-12-13"), "the message lost its first line");
});

Deno.test("a refusal that already says what to fix is left alone", () => {
  const reason = "الطلب فيه سعر والتسليم مفيهوش رقم.";
  const view = day({ orders: [order({ status: "held", desks: [desk({ status: "held", reviewNote: reason, reviewCodes: ["missing_price"] })] })] });
  const report = buildDailyReport(view);
  assert(report.text.includes(reason), "the reviewer's sentence is missing");
  assert(!report.text.includes("محددش المطلوب"), `a finding was treated as a bare refusal:\n${report.text}`);
});

Deno.test("a bare refusal says what would unblock it, instead of sending him to investigate", () => {
  const view = day({ orders: [order({ status: "held", desks: [desk({ status: "held", reviewNote: "المراجع رفض.", reviewCodes: [] })] })] });
  const report = buildDailyReport(view);
  assert(report.text.includes("المراجع رفض."), "the reviewer's sentence is missing");
  assert(report.text.includes("محددش المطلوب"), `a refusal with no finding says nothing about unblocking it:\n${report.text}`);
});

Deno.test("a failed desk carries no clock", () => {
  const view = day({
    orders: [order({ status: "failed", desks: [desk({ status: "failed", did: "", durationMs: 1046, reviewNote: "مردّش بأي شغل.", reviewCodes: ["empty_delivery"] })] })],
  });
  const report = buildDailyReport(view);
  assert(!/\d+ (ثانية|دقيقة)/.test(report.text), `a failed desk showed a duration:\n${report.text}`);
  assert(report.text.includes("مردّش بأي شغل"), "the reason was lost with the clock");
});

Deno.test("the reviewer's sentence loses the attribution the line already carries", () => {
  const view = day({
    orders: [order({
      status: "failed",
      desks: [desk({ status: "failed", did: "", reviewNote: "كريم · المبيعات مردّش بأي شغل، والتسليم فيه جزء ناقص.", reviewCodes: ["empty_delivery"] })],
    })],
  });
  const report = buildDailyReport(view);
  const line = report.text.split("\n").find((row) => row.includes("المراجع:")) ?? "";
  const mentions = line.split("كريم · المبيعات").length - 1;
  assert(mentions === 1, `the desk was named ${mentions} times in one line: ${line}`);
  assert(line.includes("مردّش بأي شغل"), `the reason was cut: ${line}`);
});

Deno.test("a failed order ends with the one thing he can act on", () => {
  const view = day({ orders: [order({ status: "failed", desks: [desk({ status: "failed", did: "" })] })] });
  const report = buildDailyReport(view);
  assert(report.text.includes("محتاج تبعت الأمر ده تاني"), `a failed order says nothing about what next:\n${report.text}`);
  const done = buildDailyReport(day());
  assert(!done.text.includes("محتاج تبعت الأمر ده تاني"), "a delivered order asks him to send it again");
});

Deno.test("a delivered order carries the manager's reason whole, name and all", () => {
  // The delivery excerpt is cut to fit a message; the manager's line never is.
  // It is short, it is the manager speaking, and its second half is the routing.
  const note = "ماهر: ده شغل المبيعات، والطلب فيه كلام عن عرض سعر.";
  const view = day({ orders: [order({ status: "done", managerNote: note })] });
  const report = buildDailyReport(view);
  assert(report.text.includes(note), `the manager's line was shortened:\n${report.text}`);
  const line = report.text.split("\n").find((row) => row.includes("ماهر")) ?? "";
  assert(line.includes("عرض سعر"), `the reason half was lost: ${line}`);
});

Deno.test("a long delivery is cut at a clause, never mid-phrase", () => {
  const did = "عرض السعر المقترح: 250 جنيه للقطعة (سعر مناسب لتكلفة الإنتاج وهامش ربح تنافسي). وصف المنتج بالأرقام: قميص صيفي مصنوع من قطن طبيعي مئة في المئة بوزن مئة وستين جرام للمتر المربع.";
  const view = day({ orders: [order({ status: "done", desks: [desk({ status: "done", did })] })] });
  const report = buildDailyReport(view);
  const line = report.text.split("\n").find((row) => row.includes("كريم") || row.includes("سلمى")) ?? "";
  const excerpt = line.split("— ")[1] ?? "";
  assert(excerpt.length > 0, `no excerpt in the line: ${line}`);
  assert(!excerpt.endsWith("قميص…"), `the excerpt stopped mid-phrase: ${excerpt}`);
  assert(/[.،:؛]$|…$/.test(excerpt), `the excerpt ends nowhere in particular: ${excerpt}`);
});

Deno.test("a question he still owes is one line, and an acknowledgement is not a question", () => {
  const priceQuestion = "واقف على حملة القميص: السعر النهائي كام بالجنيه؟";
  const ack = "تمام، سجلت: 250. الأمر بقى فيه ملاحظة واحدة منك. لو ده المطلوب قولّي «ابعت كده» وأنا أبعتها.";

  const asking = day({
    orders: [order({ id: "task_q", status: "held", desks: [], openQuestion: priceQuestion, managerNote: "ماهر: واقف على حملة القميص" })],
  });
  const asked = buildDailyReport(asking);
  assert(asked.text.includes("محتاج قرارك"), "the question is not in the part he acts on");
  assert(asked.text.includes(priceQuestion), "the manager's own question is missing");

  // The same order with desks of its own: its question lives in its block, once.
  const withDesks = day({
    orders: [order({ id: "task_d", status: "held", openQuestion: priceQuestion, desks: [desk({ status: "held", reviewNote: "سعرين في تسليم واحد." })] })],
  });
  const blockReport = buildDailyReport(withDesks);
  assert(blockReport.text.includes(`← محتاج ردك: ${priceQuestion}`), "the question is not in the order's own block");
  assert(!blockReport.text.includes("محتاج قرارك"), "an order with its own block is repeated in the summary");

  // A thread that ends in an acknowledgement: nothing to answer, so nothing printed twice.
  const acknowledged = day({
    orders: [order({ id: "task_a", status: "held", openQuestion: null, desks: [desk({ status: "held", reviewNote: "سعرين في تسليم واحد." })] })],
  });
  const quiet = buildDailyReport(acknowledged);
  assert(!quiet.text.includes("محتاج قرارك"), "an acknowledgement he already gave was printed as a decision he owes");
  assert(!quiet.text.includes(ack), "the acknowledgement reached the message");
});

Deno.test("the same question seven times is one line with the count, even if the day arrives unfolded", () => {
  const question = "واقف على جهّز المنتجات للبيع: السعر النهائي كام بالجنيه؟";
  const same = Array.from({ length: 7 }, (_, i) => order({
    id: `task_${i}`,
    status: "held",
    desks: [],
    openQuestion: question,
    managerNote: "ماهر: واقف على جهّز المنتجات للبيع",
    createdAt: `2026-12-13T17:0${i}:00.000Z`,
    time: `19:0${i}`,
  }));
  const report = buildDailyReport(day({ orders: same }));
  const decisions = report.text.split("\n").filter((line) => line.startsWith("- "));
  assert(decisions.length === 1, `the message carries ${decisions.length} decision lines for one question`);
  assert(decisions[0].includes("اتسألت 7 مرات"), `the count is missing: ${decisions[0]}`);
  assert(report.needsHim.length === 1, "the structured list carries more than one question");
});
