import { buildCompany } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { partObjective, partsSettled, queuedTask, settleQueuedTask } from "./dispatch.ts";
import { applyTaskToDaybook, assignmentsFromTask, orderFromTask } from "./daybook.ts";
import type { QueuedPart } from "./dispatch.ts";

/**
 * The queued path is what makes the company move while he is not looking, so
 * these tests hold the two rules that matter: a department's brief carries its
 * persona and its own part, and a task is not closed until every part is in.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
const objective = "اعمل خطة تسويق للشهر الجاي";
const route = routeCompanyTask(company, objective);
const queued = queuedTask({ company, taskId: "task_1", objective, route, at: "2026-12-13T02:00:00.000Z" });

Deno.test("a department's brief carries its persona and its own part only", () => {
  const brief = partObjective(company, "marketing", objective);
  const marketing = company.departments.find((department) => department.key === "marketing");
  assert(marketing, "marketing missing");
  assert(brief.includes(marketing.persona), "the brief lost the persona");
  assert(brief.includes(marketing.agentName), "the brief does not name the agent");
  assert(brief.includes(company.name), "the brief does not name the company");
  assert(brief.includes(objective), "the brief lost the task");
  assert(brief.includes("قسمك بس"), "the brief does not limit the department to its own part");
});

Deno.test("a department's brief tells it to deliver what it can and name what it cannot", () => {
  const brief = partObjective(company, "sales", "اقترح سعر للمنتج بالأرقام واكتب وصف قصير له");
  // The desk must not read a part it cannot finish as a reason to refuse the whole order, and it
  // must not claim an action it did not take.
  assert(brief.includes("سلّم الجزء اللي تقدر عليه كامل"), "the brief does not ask for the part it can finish");
  assert(brief.includes("اللي محتاج حد ينفذه"), "the brief gives no place to name the part it cannot do");
  assert(brief.includes("متقولش إنك نشرت"), "the brief does not forbid claiming an action it did not take");
});

Deno.test("a department's brief forbids handing back a template", () => {
  // A real part came back as «السعر: [الرقم] جنيه … الوزن: [الوزن] …» and the reviewer held it. The
  // brief is where that is prevented: a missing fact is proposed with a real value, not left blank.
  const brief = partObjective(company, "sales", "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام");
  assert(brief.includes("متسيبش مكان فاضي"), "the brief does not forbid leaving a blank");
  assert(brief.includes("اقترح قيمة حقيقية"), "the brief does not say to propose a real value");
  assert(brief.includes("إنها مقترحة"), "the brief does not say to mark the value as a proposal");
  assert(brief.includes("مش عندي المعلومة"), "the brief gives no sentence for a fact it does not have");
});

Deno.test("a queued task starts as working, with the departments already named", () => {
  assert(queued.status === "working", `expected working, got ${queued.status}`);
  assert(queued.stages[0].kind === "routed", "the queued task has no routing stage");
  assert(queued.stages.filter((stage) => stage.kind === "working").length === route.departmentKeys.length, "a department has no stage");
  assert(queued.answer.includes("التسويق"), "the queued answer does not say where the work started");
  assert(queued.review === null, "a queued task carries a review it did not run");
});

Deno.test("a desk that proposes real values closes the task done, in its own words, with no blank left", () => {
  // The whole path he reads, simulated without a model: the brief's rule is what a desk must follow,
  // and this is the shape of a reply that follows it. If a template could close as done, the brief
  // change would be cosmetic.
  const priceObjective = "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام";
  const priceRoute = routeCompanyTask(company, priceObjective);
  const priceTask = queuedTask({ company, taskId: "task_2", objective: priceObjective, route: priceRoute, at: "2026-12-14T01:10:00.000Z" });
  const reply = [
    "الخطة:",
    "أحدد سعر للقطعة على أساس الخامة والموسم، وأكتب وصف قصير يقول الخامة والمقاسات.",
    "الشغل:",
    "السعر المقترح: 120 جنيه للقطعة، وده مقترح لأن القميص قطن صيفي خفيف والمنافسة في السوق بين 100 و150.",
    "الوصف: قميص قطن صيفي خفيف، مناسب للشغل والخروج، متوفر بمقاسات من M لـ XL.",
    "اللي محتاج حد ينفذه: نشر العرض على صفحة المتجر.",
  ].join("\n");
  const closed = settleQueuedTask({
    company,
    task: priceTask,
    parts: [{ departmentKey: priceRoute.departmentKeys[0], status: "completed", content: reply, calls: 2 }],
    at: "2026-12-14T01:10:20.000Z",
  });
  assert(closed, "a finished desk did not close the task");
  assert(closed.status === "done", `expected done, got ${closed.status}`);
  assert(closed.answer.includes("السعر المقترح: 120 جنيه"), "the desk's own words did not reach him");
  // The budget is what was left, not a zero written in: a delivered order must not carry the
  // "budget ran out before the work finished" caveat about money it never spent.
  assert(closed.budget.remaining === Math.max(0, closed.budget.total - closed.budget.spent), "the remaining budget is not the arithmetic");
  assert(!(closed.caveat ?? "").includes("ميزانية"), `a delivered order carried a budget caveat: ${closed.caveat}`);
  assert(!/\[[^\]]+\]/.test(closed.answer), "a blank reached him");
  const order = orderFromTask({ task: priceTask, company, userId: "user-1", at: "2026-12-14T01:10:00.000Z" });
  const rows = assignmentsFromTask({
    task: priceTask,
    company,
    userId: "user-1",
    briefFor: (key) => partObjective(company, key, priceObjective),
    at: "2026-12-14T01:10:00.000Z",
  });
  const settled = applyTaskToDaybook({ order, assignments: rows, task: closed, at: "2026-12-14T01:10:20.000Z" });
  const assignment = settled.assignments.find((row) => row.departmentKey === priceRoute.departmentKeys[0]);
  assert(assignment, "the day book has no row for the desk that worked");
  assert(assignment.did.includes("120"), "the day book's did lost the work");
  assert(!/\[[^\]]+\]/.test(assignment.did), "the day book's did carries a blank");
});

Deno.test("a task is not closed while a department is still running", () => {
  const parts: QueuedPart[] = [
    { departmentKey: "marketing", status: "completed", content: "خطة الشهر جاهزة." },
    { departmentKey: "development", status: "running", content: "" },
  ];
  assert(partsSettled(parts) === false, "a running part counted as settled");
  assert(settleQueuedTask({ company, task: queued, parts }) === null, "a half-finished task was closed");
});

Deno.test("when every part is in, the task closes with one deliverable and the reviewer's line", () => {
  const parts: QueuedPart[] = [
    { departmentKey: "marketing", status: "completed", content: "خطة الشهر: 3 منشورات في الأسبوع." },
  ];
  const closed = settleQueuedTask({ company, task: queued, parts, at: "2026-12-13T02:05:00.000Z" });
  assert(closed, "a settled task did not close");
  assert(closed.status === "done", `expected done, got ${closed.status}`);
  assert(closed.answer.includes("خطة الشهر: 3 منشورات"), "the deliverable is missing");
  assert(closed.answer.includes(company.reviewer.name), "the answer does not say who reviewed it");
  assert(!/dept:|slotKey|jobKey/.test(closed.answer), "an internal name leaked into what he reads");
});

Deno.test("a part that came back unfinished holds the task instead of closing it", () => {
  const parts: QueuedPart[] = [
    { departmentKey: "marketing", status: "completed", content: "خطة الشهر عن [اسم المنتج]." },
  ];
  const closed = settleQueuedTask({ company, task: queued, parts });
  assert(closed?.status === "held", `expected held, got ${closed?.status}`);
  assert(closed.review?.verdict === "revise", "held work has no refusal behind it");
});

Deno.test("a desk's duration is measured by the queue, not by when we settled", () => {
  const parts: QueuedPart[] = [{
    departmentKey: "marketing",
    status: "completed",
    content: "الخطة:\n- أعمل 3 منشورات\nالشغل:\nخطة الشهر جاهزة.",
    startedAt: "2026-12-13T19:00:00.000Z",
    finishedAt: "2026-12-13T19:02:30.000Z",
  }];
  const closed = settleQueuedTask({ company, task: queued, parts, at: "2026-12-13T19:03:00.000Z" });
  assert(closed, "a settled task did not close");
  const stage = closed.stages.find((candidate) => candidate.kind === "working");
  assert(stage?.startedAt === "2026-12-13T19:00:00.000Z", `wrong start: ${stage?.startedAt}`);
  assert(stage?.finishedAt === "2026-12-13T19:02:30.000Z", `wrong finish: ${stage?.finishedAt}`);

  const order = orderFromTask({ task: closed, company, userId: "user-1", at: "2026-12-13T19:00:00.000Z" });
  const rows = assignmentsFromTask({
    task: closed,
    company,
    userId: "user-1",
    briefFor: () => "بريف",
    at: "2026-12-13T19:00:00.000Z",
  });
  const folded = applyTaskToDaybook({ order, assignments: rows, task: closed, at: "2026-12-13T19:03:00.000Z" });
  assert(
    folded.assignments[0].durationMs === 150000,
    `the day book reports ${folded.assignments[0].durationMs}ms instead of the two and a half minutes the desk took`,
  );
});

Deno.test("a department that failed is not reported as a finished job", () => {
  const parts: QueuedPart[] = [
    { departmentKey: "marketing", status: "failed", content: "", error: "router_500" },
  ];
  const closed = settleQueuedTask({ company, task: queued, parts });
  assert(closed?.status === "failed", `expected failed, got ${closed?.status}`);
  assert(closed.work[0].status === "failed", "the department is not recorded as failed");
});

Deno.test("a discount request is answered with one final price, because the reviewer refuses two", () => {
  const brief = partObjective(company, "marketing", "اعمل حملة بسعر نهائي بعد خصم عشرة في المية");
  assert(
    brief.includes("سلّم سعر واحد نهائي بس"),
    "the desk is told to deliver a single final price",
  );
  assert(
    brief.includes("بيترفض"),
    "and told why: a delivery with more than one price is refused",
  );
});
