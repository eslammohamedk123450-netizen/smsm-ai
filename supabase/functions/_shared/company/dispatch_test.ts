import { buildCompany } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { partObjective, partsSettled, queuedTask, settleQueuedTask } from "./dispatch.ts";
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

Deno.test("a queued task starts as working, with the departments already named", () => {
  assert(queued.status === "working", `expected working, got ${queued.status}`);
  assert(queued.stages[0].kind === "routed", "the queued task has no routing stage");
  assert(queued.stages.filter((stage) => stage.kind === "working").length === route.departmentKeys.length, "a department has no stage");
  assert(queued.answer.includes("التسويق"), "the queued answer does not say where the work started");
  assert(queued.review === null, "a queued task carries a review it did not run");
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

Deno.test("a department that failed is not reported as a finished job", () => {
  const parts: QueuedPart[] = [
    { departmentKey: "marketing", status: "failed", content: "", error: "router_500" },
  ];
  const closed = settleQueuedTask({ company, task: queued, parts });
  assert(closed?.status === "failed", `expected failed, got ${closed?.status}`);
  assert(closed.work[0].status === "failed", "the department is not recorded as failed");
});
