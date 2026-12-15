import { buildCompany } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { splitReply } from "./dispatch.ts";
import {
  applyTaskToDaybook,
  askedLine,
  assignmentsFromTask,
  buildDayView,
  dayInCairo,
  headlineFor,
  orderFromTask,
  timeInCairo,
} from "./daybook.ts";
import type { CompanyTaskResult } from "./types.ts";

/**
 * The day book has one job: he opens it at 11pm and knows in ten seconds what
 * the company did today. These tests hold that, and they hold the honesty of
 * the columns: a plan is never invented for a desk that did not write one, a
 * desk that did nothing is named in a line rather than shown as an empty row,
 * and "today" is his day in Cairo, not the server's day in UTC.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });

Deno.test("today is his day in Cairo, not the server's day in UTC", () => {
  assert(dayInCairo("2026-12-13T21:30:00.000Z") === "2026-12-13", "an evening in Cairo fell on the wrong day");
  assert(dayInCairo("2026-12-13T22:30:00.000Z") === "2026-12-14", "after midnight in Cairo stayed on the previous day");
  assert(timeInCairo("2026-12-13T21:30:00.000Z") === "23:30", `wrong local time: ${timeInCairo("2026-12-13T21:30:00.000Z")}`);
});

Deno.test("a reply is split into what it organised and what it did", () => {
  const both = splitReply("الخطة:\n- منشورات\n- رسائل\nالشغل:\nالخطة الكاملة للشهر جاهزة.");
  assert(both.organised === "- منشورات\n- رسائل", `organised was ${JSON.stringify(both.organised)}`);
  assert(both.did === "الخطة الكاملة للشهر جاهزة.", `did was ${JSON.stringify(both.did)}`);

  const workOnly = splitReply("خطة الشهر جاهزة.");
  assert(workOnly.organised === null, "a plan was invented for a reply that had none");
  assert(workOnly.did === "خطة الشهر جاهزة.", "the work was lost");

  const planOnly = splitReply("الخطة:\n- هعمل منشورات");
  assert(planOnly.organised === "- هعمل منشورات", "the plan was lost");
  assert(planOnly.did === "", "a plan was reported as work");
});

function task(overrides: Partial<CompanyTaskResult> = {}): CompanyTaskResult {
  const objective = "اعمل خطة تسويق للشهر الجاي";
  const route = routeCompanyTask(company, objective);
  return {
    id: "task_1",
    companyId: company.id,
    objective,
    route,
    status: "done",
    stages: [
      { kind: "routed", label: "راحت على التسويق", at: "2026-12-13T19:00:00.000Z" },
      { kind: "working", label: "سلمى خلّص شغله", at: "2026-12-13T19:00:20.000Z", departmentKey: "marketing" },
      { kind: "review", label: "ليلى: التسليم عدّى", at: "2026-12-13T19:00:30.000Z" },
      { kind: "closed", label: "التسليم جاهز", at: "2026-12-13T19:00:30.000Z" },
    ],
    work: [{
      departmentKey: "marketing",
      departmentName: "التسويق",
      agentName: "سلمى",
      status: "completed",
      content: "الخطة:\n- 3 منشورات\nالشغل:\nخطة الشهر جاهزة.",
      calls: 1,
    }],
    answer: "خطة الشهر جاهزة.",
    review: { verdict: "approve", findings: [], line: "ليلى قريت التسليم." },
    caveat: null,
    budget: { total: 4, spent: 1, remaining: 3 },
    ...overrides,
  };
}

Deno.test("the order carries the manager's instruction in his words, with its time", () => {
  const order = orderFromTask({ task: task(), company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  assert(order.id === "task_1", "the order is not the task");
  assert(order.day === "2026-12-13", "the order landed on the wrong day");
  assert(order.managerNote.includes(company.manager.name), "the order does not say who ordered it");
  assert(order.managerNote.includes("التسويق"), "the order does not say which desk it went to");
  assert(order.status === "done", `wrong status: ${order.status}`);
  assert(order.closedAt === "2026-12-13T19:00:00.000Z", "a finished order has no close time");

  const triaged = orderFromTask({
    task: task({ status: "triage", route: { departmentKeys: [], triage: true, reason: "مفيش قسم واضح", confidence: "low", considered: [] }, work: [] }),
    company,
    userId: "user-1",
    at: "2026-12-13T19:00:00.000Z",
  });
  assert(triaged.managerNote.includes("خدها"), "a triaged order does not say the manager took it");
});

Deno.test("every desk the manager gave it to gets one row, with what it was told", () => {
  const rows = assignmentsFromTask({
    task: task(),
    company,
    userId: "user-1",
    briefFor: (key) => `بريف ${key}`,
    at: "2026-12-13T19:00:00.000Z",
  });
  assert(rows.length === 1, `expected one desk, got ${rows.length}`);
  assert(rows[0].id === "task_1:marketing", `wrong assignment id: ${rows[0].id}`);
  assert(rows[0].brief === "بريف marketing", "the brief is not what the desk was told");
  assert(rows[0].status === "queued", `a new assignment should be queued, got ${rows[0].status}`);
  assert(rows[0].did === "", "a new assignment already has work in it");
  assert(rows[0].organised === null, "a new assignment already has a plan in it");
});

Deno.test("when the work comes back, the row gets its plan, its work, its time and the reviewer's reason", () => {
  const rows = assignmentsFromTask({
    task: task(),
    company,
    userId: "user-1",
    briefFor: () => "بريف",
    at: "2026-12-13T19:00:00.000Z",
  });
  const order = orderFromTask({ task: task(), company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const closed = applyTaskToDaybook({ order, assignments: rows, task: task(), at: "2026-12-13T19:00:30.000Z" });
  const row = closed.assignments[0];
  assert(row.organised === "- 3 منشورات", `organised was ${JSON.stringify(row.organised)}`);
  assert(row.did === "خطة الشهر جاهزة.", `did was ${JSON.stringify(row.did)}`);
  assert(row.status === "done", `wrong desk status: ${row.status}`);
  assert(row.finishedAt === "2026-12-13T19:00:30.000Z", "the desk has no finish time");
  // The clock starts when the desk began its part (19:00:20), not when the
  // order was placed, so the number answers "how long did this take".
  assert(row.durationMs === 10000, `wrong duration: ${row.durationMs}`);
  assert(row.reviewNote === null, "an approved delivery carries a refusal note");

  const held = applyTaskToDaybook({
    order,
    assignments: rows,
    task: task({
      status: "held",
      review: { verdict: "revise", findings: [{ code: "missing_price", note: "الطلب فيه سعر والتسليم مفيهوش رقم." }], line: "ليلى وقفت التسليم." },
    }),
    at: "2026-12-13T19:00:30.000Z",
  });
  assert(held.assignments[0].reviewNote?.includes("سعر"), "a held desk does not carry the reviewer's reason");
  assert(held.assignments[0].status === "held", `a refused desk was reported as ${held.assignments[0].status}`);
  assert(held.order.status === "held", "the order did not follow the desk");
});

Deno.test("a desk that never answered is not given work it did not do", () => {
  const rows = assignmentsFromTask({
    task: task(),
    company,
    userId: "user-1",
    briefFor: () => "بريف",
    at: "2026-12-13T19:00:00.000Z",
  });
  const order = orderFromTask({ task: task(), company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const closed = applyTaskToDaybook({ order, assignments: rows, task: task({ work: [] }), at: "2026-12-13T19:00:30.000Z" });
  assert(closed.assignments[0].did === "", "work appeared for a desk that never answered");
  assert(closed.assignments[0].status === "queued", "a silent desk was reported as done");
});

Deno.test("an approved order carries her line, on the order and on the desk", () => {
  // 14 Dec: ليلى approved task_ee8e2c0c and the day book had nowhere to put her line, because
  // reviewNote only ever holds a refusal. An approval is a verdict too, and it is what he reads.
  const approved = task();
  const order = orderFromTask({ task: approved, company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const rows = assignmentsFromTask({ task: approved, company, userId: "user-1", briefFor: () => "بريف", at: "2026-12-13T19:00:00.000Z" });
  const closed = applyTaskToDaybook({ order, assignments: rows, task: approved, at: "2026-12-13T19:00:30.000Z" });
  assert(closed.order.reviewLine === "ليلى قريت التسليم.", `the order lost her line: ${closed.order.reviewLine}`);
  assert(closed.assignments[0].reviewLine === "ليلى قريت التسليم.", "the desk row lost her line");
  assert(closed.assignments[0].reviewNote === null, "an approval was written into the refusal column");

  const view = buildDayView({
    day: "2026-12-13",
    orders: [closed.order],
    assignments: closed.assignments,
    departments: company.departments.map((d) => ({ key: d.key, name: d.name })),
  });
  assert(view.orders[0].reviewLine === "ليلى قريت التسليم.", "the day view lost her line");
  assert(view.orders[0].desks[0].reviewLine === "ليلى قريت التسليم.", "the day view lost her line on the desk");
});

Deno.test("a held order carries her reason and no approval line", () => {
  const held = task({
    status: "held",
    review: { verdict: "revise", findings: [{ code: "missing_price", note: "الطلب فيه سعر والتسليم مفيهوش رقم." }], line: "ليلى وقفت التسليم." },
  });
  const order = orderFromTask({ task: held, company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const rows = assignmentsFromTask({ task: held, company, userId: "user-1", briefFor: () => "بريف", at: "2026-12-13T19:00:00.000Z" });
  const closed = applyTaskToDaybook({ order, assignments: rows, task: held, at: "2026-12-13T19:00:30.000Z" });
  assert(closed.assignments[0].reviewNote === "الطلب فيه سعر والتسليم مفيهوش رقم.", "the refusal note is missing");
  assert(closed.assignments[0].reviewLine === null, "a refusal was written into the approval column");
  assert(closed.order.reviewLine === null, "a refused order carries an approval line");
});

Deno.test("the whole day reads as one line, then the orders, then the desks that did nothing", () => {
  const order = orderFromTask({ task: task(), company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const rows = applyTaskToDaybook({
    order,
    assignments: assignmentsFromTask({ task: task(), company, userId: "user-1", briefFor: () => "بريف", at: "2026-12-13T19:00:00.000Z" }),
    task: task(),
    at: "2026-12-13T19:00:30.000Z",
  }).assignments;

  const view = buildDayView({
    day: "2026-12-13",
    orders: [order],
    assignments: rows,
    departments: company.departments.map((department) => ({ key: department.key, name: department.name })),
  });
  assert(view.headline === "النهاردة 1 أمر، 1 اتسلّم.", `wrong headline: ${view.headline}`);
  assert(view.orders.length === 1, "the order is missing");
  assert(view.orders[0].time === "21:00", `the order has no local time: ${view.orders[0].time}`);
  assert(view.orders[0].desks.length === 1, "the desk is missing from the order");
  assert(view.idleDesks.length === 8, `expected eight idle desks, got ${view.idleDesks.length}`);
  assert(!view.idleDesks.some((desk) => desk.key === "marketing"), "a busy desk was reported as idle");
});

Deno.test("a day with nothing in it says so in one line", () => {
  const view = buildDayView({ day: "2026-12-13", orders: [], assignments: [], departments: company.departments });
  assert(view.headline === "النهاردة مفيش شغل في الشركة.", `wrong headline: ${view.headline}`);
  assert(view.orders.length === 0, "an empty day has orders");
  assert(view.idleDesks.length === 9, "an empty day should name every desk as idle");
  assert(headlineFor({ orders: 2, done: 1, held: 1, running: 0, waiting: 0 }) === "النهاردة 2 أوامر، 1 اتسلّم، 1 موقوف.", "the headline loses a state");
});

Deno.test("the reviewer's findings ride on the desk row, so a bare refusal can be told from a named one", () => {
  const rows = assignmentsFromTask({ task: task(), company, userId: "user-1", briefFor: () => "بريف", at: "2026-12-13T19:00:00.000Z" });
  const order = orderFromTask({ task: task(), company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  assert(rows[0].reviewCodes.length === 0, "a queued desk already carries review findings");

  const named = applyTaskToDaybook({
    order,
    assignments: rows,
    task: task({
      status: "held",
      review: { verdict: "revise", findings: [{ code: "missing_price", note: "الطلب فيه سعر والتسليم مفيهوش رقم." }], line: "ليلى وقفت التسليم." },
    }),
    at: "2026-12-13T19:00:30.000Z",
  });
  assert(named.assignments[0].reviewCodes.join(",") === "missing_price", `wrong codes: ${named.assignments[0].reviewCodes.join(",")}`);

  const bare = applyTaskToDaybook({
    order,
    assignments: rows,
    task: task({ status: "held", review: { verdict: "revise", findings: [], line: "ليلى وقفت التسليم." } }),
    at: "2026-12-13T19:00:30.000Z",
  });
  assert(bare.assignments[0].reviewCodes.length === 0, "a refusal with no findings invented one");
  assert(bare.assignments[0].reviewNote === "ليلى وقفت التسليم.", "the reviewer's line was lost");
});

/** A held order with a question standing and no desk on it: the shape the page
 * draws as a card with a box. */
function waitingOrder(id: string, objective: string, at: string): CompanyTaskResult {
  const route = routeCompanyTask(company, objective);
  return {
    id,
    companyId: company.id,
    objective,
    route: { ...route, departmentKeys: [], reason: "السعر النهائي كام بالجنيه؟" },
    status: "held",
    stages: [{ kind: "routed", label: "ماهر خد المهمة", at }],
    work: [],
    answer: "واقف على حملة القميص: السعر النهائي كام بالجنيه؟",
    review: null,
    caveat: "الأمر مستني السعر منك.",
    budget: { total: 0, spent: 0, remaining: 0 },
    thread: {
      messages: [{ role: "manager", text: "واقف على حملة القميص: السعر النهائي كام بالجنيه؟", at }],
      awaiting: true,
      cleared: false,
      revision: 0,
    },
  };
}

Deno.test("the same question asked three times is one card that says so", () => {
  const view = buildDayView({
    day: "2026-12-13",
    orders: [
      orderFromTask({ task: waitingOrder("task_a", "اعمل حملة للقميص", "2026-12-13T19:00:00.000Z"), company, userId: "u", at: "2026-12-13T19:00:00.000Z" }),
      orderFromTask({ task: waitingOrder("task_b", "اعمل حملة للقميص", "2026-12-13T19:00:40.000Z"), company, userId: "u", at: "2026-12-13T19:00:40.000Z" }),
      orderFromTask({ task: waitingOrder("task_c", "اعمل حملة للقميص", "2026-12-13T19:01:20.000Z"), company, userId: "u", at: "2026-12-13T19:01:20.000Z" }),
    ],
    assignments: [],
    departments: company.departments.map((desk) => ({ key: desk.key, name: desk.name })),
  });

  assert(view.orders.length === 1, `the page would draw ${view.orders.length} cards for one question`);
  const card = view.orders[0];
  assert(card.askedTimes === 3, `the card says it was asked ${card.askedTimes} times`);
  assert(card.askedLine === "اتسألت 3 مرات", `the line reads ${JSON.stringify(card.askedLine)}`);
  assert((card.duplicateOrderIds ?? []).length === 2, "the folded orders are not recorded on the card");
  assert(view.counts.orders === 1, `the day counts ${view.counts.orders} orders for one question`);
  assert(view.orders[0].openQuestion !== null, "the card lost the question it is asking");
});

Deno.test("two questions that differ, or one that already reached a desk, stay two cards", () => {
  const differs = buildDayView({
    day: "2026-12-13",
    orders: [
      orderFromTask({ task: waitingOrder("task_a", "اعمل حملة للقميص", "2026-12-13T19:00:00.000Z"), company, userId: "u", at: "2026-12-13T19:00:00.000Z" }),
      orderFromTask({ task: waitingOrder("task_b", "اعمل حملة للبنطلون", "2026-12-13T19:00:10.000Z"), company, userId: "u", at: "2026-12-13T19:00:10.000Z" }),
    ],
    assignments: [],
    departments: company.departments.map((desk) => ({ key: desk.key, name: desk.name })),
  });
  assert(differs.orders.length === 2, "two different questions were folded into one card");

  const ran = buildDayView({
    day: "2026-12-13",
    orders: [
      orderFromTask({ task: waitingOrder("task_a", "اعمل حملة للقميص", "2026-12-13T19:00:00.000Z"), company, userId: "u", at: "2026-12-13T19:00:00.000Z" }),
      orderFromTask({ task: task({ id: "task_done" }), company, userId: "u", at: "2026-12-13T19:05:00.000Z" }),
    ],
    assignments: [],
    departments: company.departments.map((desk) => ({ key: desk.key, name: desk.name })),
  });
  assert(ran.orders.length === 2, "a question and a finished order were folded into one card");
});

Deno.test("the count reads like a person wrote it", () => {
  assert(askedLine(1) === null, "a question asked once got a count line");
  assert(askedLine(2) === "اتسألت مرتين", `two reads as ${askedLine(2)}`);
  assert(askedLine(3) === "اتسألت 3 مرات", `three reads as ${askedLine(3)}`);
  assert(askedLine(12) === "اتسألت 12 مرة", `twelve reads as ${askedLine(12)}`);
});

// ---------------------------------------------------------------------------
// The headline counts the set the report prints
// ---------------------------------------------------------------------------

function heldOrder(id: string, objective: string, createdAt: string): Parameters<typeof buildDayView>[0]["orders"][number] {
  return {
    id,
    companyId: "company_1",
    userId: "user_1",
    day: "2026-12-14",
    objective,
    managerNote: null,
    reviewLine: null,
    status: "held",
    createdAt,
    closedAt: createdAt,
    thread: null,
  };
}

function doneOrder(id: string, objective: string, createdAt: string): Parameters<typeof buildDayView>[0]["orders"][number] {
  return { ...heldOrder(id, objective, createdAt), status: "done" };
}

const DEPARTMENTS = company.departments.map((d) => ({ key: d.key, name: d.name }));

Deno.test("the headline adds up after folding: every count is of the same orders", () => {
  // His own 15 Dec replay: seven identical waiting orders and three delivered ones produced
  // «9 أوامر، 3 اتسلّم، 12 موقوف» - the orders from the folded list, the statuses from the rows,
  // and 3 + 12 is not 9. The headline is the one line he reads.
  const orders = [
    doneOrder("o1", "اعمل عرض سعر", "2026-12-14T09:00:00.000Z"),
    doneOrder("o2", "جهّزوا حملة", "2026-12-14T10:00:00.000Z"),
    doneOrder("o3", "اكتب وصف", "2026-12-14T11:00:00.000Z"),
    ...Array.from({ length: 7 }, (_, index) =>
      heldOrder(`h${index}`, "جهّز المنتجات للبيع", `2026-12-14T12:0${index}:00.000Z`)),
  ];
  const view = buildDayView({ day: "2026-12-14", orders, assignments: [], departments: DEPARTMENTS });
  assert(view.orders.length === 4, `expected four cards, got ${view.orders.length}`);
  assert(view.counts.orders === 4, `the order count is not the printed set: ${view.counts.orders}`);
  assert(view.counts.done === 3 && view.counts.held === 1, `status counts are not of the printed set: ${JSON.stringify(view.counts)}`);
  assert(
    view.counts.orders === view.counts.done + view.counts.held + view.counts.running + view.counts.waiting,
    `the headline does not add up: ${view.headline}`,
  );
  assert(view.headline.includes("4 أوامر"), `wrong order count in the headline: ${view.headline}`);
});

Deno.test("a different refusal reason still keeps two cards, whatever the words", () => {
  // The fold may not merge a campaign refused for two different price contradictions: those are two
  // facts, and the report exists to say them.
  const rows = [
    { id: "r1", orderId: "a", companyId: "company_1", userId: "user_1", day: "2026-12-14", departmentKey: "marketing" as const, departmentName: "التسويق", agentName: "سلمى", brief: "", organised: null, did: "", status: "held" as const, reviewNote: "التسليم فيه أكتر من سعر: 350 و315 و200.", reviewLine: null, reviewCodes: [], startedAt: null, finishedAt: null, durationMs: null },
    { id: "r2", orderId: "b", companyId: "company_1", userId: "user_1", day: "2026-12-14", departmentKey: "marketing" as const, departmentName: "التسويق", agentName: "سلمى", brief: "", organised: null, did: "", status: "held" as const, reviewNote: "التسليم فيه أكتر من سعر: 270 و450.", reviewLine: null, reviewCodes: [], startedAt: null, finishedAt: null, durationMs: null },
  ];
  const view = buildDayView({
    day: "2026-12-14",
    orders: [
      heldOrder("a", "جهّزوا حملة لقميص القطن الصيفي", "2026-12-14T09:00:00.000Z"),
      heldOrder("b", "جهّزوا حملة لقميص القطن الصيفي", "2026-12-14T10:00:00.000Z"),
    ],
    assignments: rows as never,
    departments: DEPARTMENTS,
  });
  assert(view.orders.length === 2, "two different refusals were folded into one");
});
