import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore, DepartmentRunner } from "./handler.ts";
import {
  isRelease,
  isReleaseOnly,
  managerOnHold,
  managerOpening,
  managerReply,
  notesOf,
  orderObjective,
  tooThinToBrief,
} from "./conversation.ts";
import { buildDayView, orderFromTask } from "./daybook.ts";
import type { AssignmentRow } from "./daybook.ts";
import { partObjective } from "./dispatch.ts";
import { buildDailyReport } from "./report.ts";
import { routeCompanyTask } from "./routing.ts";
import type { Company, CompanyTaskResult, OrderThread } from "./types.ts";

/**
 * The manager conversation, tested at the two places it can go wrong.
 *
 * The rules are the user's own: the manager talks first, nothing goes out until
 * he says «ابعت كده», and a held order resumes with a revision counter instead of
 * starting over. A refusal that reads as a go-ahead ("متبعتش") would send work he
 * told the manager not to send, so that is tested hardest.
 */

/**
 * A count TS cannot fold into a literal. Control-flow analysis sees an array declared as [] and
 * narrows `.length` to 0 even when a callback it cannot follow is what fills it, so the assertion
 * compared 0 with 1 and the file never compiled - which is why nothing ever ran it.
 */
const countOf = (items: readonly unknown[]): number => items.length;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const AT = "2026-12-14T02:00:00.000Z";

function memoryStore(): CompanyStore & { companies: Company[]; tasks: CompanyTaskResult[] } {
  const companies: Company[] = [];
  const tasks: CompanyTaskResult[] = [];
  return {
    companies,
    tasks,
    listCompanies: async () => [...companies].reverse(),
    loadCompany: async (_userId, companyId) =>
      (companyId ? companies.find((company) => company.id === companyId) : companies[companies.length - 1]) ?? null,
    saveCompany: async (_userId, company) => {
      const saved = { ...company, id: company.id || crypto.randomUUID() };
      const at = companies.findIndex((candidate) => candidate.name === saved.name);
      if (at >= 0) companies[at] = saved;
      else companies.push(saved);
      return saved;
    },
    listTasks: async (_userId, companyId, limit) =>
      tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    saveTask: async (_userId, task) => {
      const at = tasks.findIndex((candidate) => candidate.id === task.id);
      if (at >= 0) tasks[at] = task;
      else tasks.unshift(task);
    },
  };
}

/** A department that answers with whatever the test scripts, and records its briefs. */
function scriptedDepartment(reply: (departmentKey: string) => string) {
  const briefs: Array<{ departmentKey: string; brief: string }> = [];
  const runner: DepartmentRunner = async ({ departmentKey, brief }) => {
    briefs.push({ departmentKey, brief });
    return { content: reply(departmentKey), calls: 1 };
  };
  return { runner, briefs };
}

async function companyWith(store: ReturnType<typeof memoryStore>): Promise<Company> {
  const created = await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1",
    store,
    runDepartment: async () => ({ content: "", calls: 0 }),
    now: () => AT,
  });
  return created.body.company as Company;
}

// ---------------------------------------------------------------- the rules

Deno.test("a release is his own words, and a refusal is never read as one", () => {
  for (const said of ["ابعت كده", "ابعت", "ماشي ابعت", "ابعتها", "send it", "ابعت كده بقى", "حط السعر 350 جنيه وابعت كده"]) {
    assert(isRelease(said), `«${said}» did not release the order`);
  }
  for (const said of ["متبعتش", "لا تبعت", "بلاش تبعت دلوقتي", "استنى", "ابعتش", "مش دلوقتي", ""]) {
    assert(!isRelease(said), `«${said}» released the order`);
  }
});

Deno.test("a message that only releases carries no detail; one that adds something does", () => {
  assert(isReleaseOnly("ابعت كده"), "a bare release counted as a detail");
  assert(isReleaseOnly("ابعت"), "a bare release counted as a detail");
  assert(!isReleaseOnly("ابعت كده بس السعر 350"), "a release with a price counted as a bare release");
});

Deno.test("his notes are kept and the release itself is not one of them", () => {
  const thread: OrderThread = {
    messages: [
      { role: "manager", text: "قولّي المطلوب", at: AT },
      { role: "user", text: "السعر 350 جنيه", at: AT },
      { role: "manager", text: "تمام؟", at: AT },
      { role: "user", text: "ابعت كده", at: AT },
    ],
    awaiting: false,
    cleared: true,
    revision: 0,
  };
  assert(notesOf(thread).length === 1, `the release leaked into the notes: ${notesOf(thread).join(" | ")}`);
  assert(notesOf(thread)[0] === "السعر 350 جنيه", "the note was lost");
});

Deno.test("the desk reads his words plus what he added, and his objective is not rewritten", () => {
  const brief = orderObjective("اعمل عرض سعر للقميص", ["السعر 350", "الكمية 20"]);
  assert(brief.startsWith("اعمل عرض سعر للقميص"), "his objective was rewritten");
  assert(brief.includes("السعر 350") && brief.includes("الكمية 20"), "his details are missing from the brief");
  assert(orderObjective("اعمل عرض سعر للقميص", []) === "اعمل عرض سعر للقميص", "an order with no notes was changed");
});

Deno.test("the manager talks first only when the order cannot be briefed", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const thin = routeCompanyTask(company, "سعر القميص");
  assert(tooThinToBrief("سعر القميص"), "a two-word order was treated as briefable");
  assert(managerOpening({ company, objective: "سعر القميص", route: thin, at: AT }) !== null, "no question on a thin order");

  const clear = "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له";
  const clearRoute = routeCompanyTask(company, clear);
  assert(managerOpening({ company, objective: clear, route: clearRoute, at: AT }) === null, "the manager asked about a clear order");
});

Deno.test("a detail keeps the manager talking; only a release sends the order", () => {
  const thread: OrderThread = {
    messages: [{ role: "manager", text: "قولّي المطلوب", at: AT }],
    awaiting: true,
    cleared: false,
    revision: 0,
  };
  const company = { manager: { name: "ماهر" } } as Company;
  const detail = managerReply({ company, thread, text: "السعر 350 جنيه", at: AT });
  assert(!detail.dispatch, "a detail released the order");
  assert(detail.thread.awaiting, "the manager stopped waiting after a detail");
  assert(notesOf(detail.thread).includes("السعر 350 جنيه"), "the detail was not recorded");

  const release = managerReply({ company, thread: detail.thread, text: "ابعت كده", at: AT });
  assert(release.dispatch, "his release did not send the order");
  assert(!release.thread.awaiting, "the manager is still waiting after a release");
  assert(release.thread.cleared, "the release was not recorded");
});

Deno.test("the question on a held order quotes the reviewer's own sentence", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const thread = managerOnHold({
    company,
    thread: undefined,
    reviewerLine: "الطلب فيه سعر والتسليم مفيهوش أي رقم.",
    at: AT,
  });
  assert(thread.awaiting, "the manager did not ask about a held order");
  assert(thread.messages[0].text.includes("الطلب فيه سعر والتسليم مفيهوش أي رقم"), "the reviewer's reason was lost");
});

// ---------------------------------------------------------------- the handler

Deno.test("a release with no department in sight does not dispatch to nobody", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const queued: string[] = [];
  const { runner } = scriptedDepartment(() => "الشغل: حاجة");

  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "سؤال" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const orderId = (sent.body.task as CompanyTaskResult).id;
  assert((sent.body.task as CompanyTaskResult).route.triage, "the fixture routed an order that should fit nobody");

  const released = await handleCompanyRequest({
    body: { action: "talk", orderId, text: "ابعت كده" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const task = released.body.task as CompanyTaskResult;
  assert(released.status === 200, `an unplaceable order was dispatched: ${released.status}`);
  assert(queued.length === 0, "an order with no department was queued");
  assert(task.thread?.awaiting === true, "the manager stopped asking about an unplaceable order");
  assert(task.thread?.messages[task.thread.messages.length - 1].text.includes("مين يمسك"), "the manager did not say what he needs");
});

Deno.test("a thin order is a question before it is work: nothing runs and nothing is spent", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const queued: string[] = [];
  const { runner } = scriptedDepartment(() => "الشغل: حاجة");

  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "حملة تسويق" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const task = sent.body.task as CompanyTaskResult;
  assert(sent.status === 202, `the order was not accepted: ${sent.status}`);
  assert(task.status === "triage", `a thin order was dispatched as ${task.status}`);
  assert(task.thread?.awaiting === true, "the manager did not ask anything");
  assert(queued.length === 0, "a thin order queued work");
  assert(store.tasks.length === 1, "the question was not recorded as an order");
  assert(store.tasks[0].answer.startsWith(company.manager.name), "the question is not attributed to the manager");
});

Deno.test("his answer is recorded, and the order goes out only when he says «ابعت كده»", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const queued: CompanyTaskResult[] = [];
  const { runner } = scriptedDepartment(() => "الشغل: حاجة");

  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "حملة تسويق" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const orderId = (sent.body.task as CompanyTaskResult).id;

  const talked = await handleCompanyRequest({
    body: { action: "talk", orderId, text: "السعر 350 جنيه والكمية 20" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const talking = talked.body.task as CompanyTaskResult;
  assert(talked.status === 200, `the answer was refused: ${talked.status}`);
  assert(queued.length === 0, "his answer dispatched the order on its own");
  assert(talking.thread?.awaiting === true, "the manager did not stay waiting for the go-ahead");
  assert(talking.notes?.includes("السعر 350 جنيه والكمية 20"), "his details were not kept");

  const released = await handleCompanyRequest({
    body: { action: "talk", orderId, text: "ابعت كده" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const running = released.body.task as CompanyTaskResult;
  assert(released.status === 202, `the release did not send the order: ${released.status}`);
  assert(running.status === "working", `the released order is ${running.status}`);
  assert(running.id === orderId, "the release made a second order instead of moving this one");
  assert(running.thread?.revision === 1, `the revision counter is ${running.thread?.revision}`);
  assert(running.thread?.cleared === true, "the release was not recorded on the order");
  assert(running.notes?.includes("السعر 350 جنيه والكمية 20"), "the details were lost on dispatch");

  // The desk is briefed with what he told the manager, not only the two words he started with.
  const brief = partObjective(company, running.route.departmentKeys[0], running.objective, running.notes ?? []);
  assert(brief.includes("السعر 350 جنيه"), "the department was not told the price he gave");
});

Deno.test("a held order asks him what to change, and resumes as the next revision with the reason in the brief", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const { runner, briefs } = scriptedDepartment(() => "الشغل: عرض سعر للقميص القطن الصيفي، المقاس وسط، اللون أبيض.");

  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل عرض سعر للقميص القطن الصيفي بسعر 350 جنيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
    writeDaybook: async () => {},
    now: () => AT,
  });
  const held = sent.body.task as CompanyTaskResult;
  assert(held.status === "held", `the order was not held: ${held.status}`);
  assert(held.thread?.awaiting === true, "a held order did not ask him anything");
  assert(
    held.thread.messages[held.thread.messages.length - 1].text.includes(company.reviewer.name),
    "the reviewer is not named in the question",
  );

  const released = await handleCompanyRequest({
    body: { action: "talk", orderId: held.id, text: "حط السعر 350 جنيه وابعت كده" },
    userId: "user-1",
    store,
    runDepartment: runner,
    writeDaybook: async () => {},
    now: () => AT,
  });
  const resumed = released.body.task as CompanyTaskResult;
  assert(resumed.id === held.id, "the held order was replaced instead of resumed");
  assert(resumed.thread?.revision === 2, `the resumed order is revision ${resumed.thread?.revision}`);
  assert(resumed.notes?.includes("حط السعر 350 جنيه وابعت كده"), "his answer was lost on resume");
  assert(
    briefs.some((entry) => entry.brief.includes("350 جنيه")),
    "the second run was not told the price he gave",
  );
  assert(
    briefs.some((entry) => entry.brief.includes("النسخة اللي قبل دي اترفضت")),
    "the second run was not told why the first came back",
  );
});

Deno.test("a price the brief does not settle is a question on the order, not a number a desk invents", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const queued: string[] = [];
  const { runner, briefs } = scriptedDepartment(() => "الشغل: عرض سعر للقميص القطن الصيفي.");

  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل عرض سعر للقميص القطن الصيفي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const asked = sent.body.task as CompanyTaskResult;
  assert(sent.status === 202, `the order was refused: ${sent.status}`);
  assert(asked.thread?.awaiting === true, "the manager did not ask for the price");
  assert((asked.thread?.messages[0].text ?? "").includes("السعر النهائي كام"), "the question does not ask for the number");
  assert(asked.route.departmentKeys.length === 0, "a desk was put on an order with no price");
  assert(queued.length === 0, "an order with no price was queued");

  const released = await handleCompanyRequest({
    body: { action: "talk", orderId: asked.id, text: "السعر 350 جنيه، ابعت كده" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  const running = released.body.task as CompanyTaskResult;
  assert(released.status === 202, `his price did not send the order: ${released.status}`);
  assert(running.thread?.revision === 1, `the revision counter is ${running.thread?.revision}`);
  assert(countOf(queued) === 1, "the order was not queued once the price was known");
  const brief = partObjective(company, running.route.departmentKeys[0], running.objective, running.notes ?? []);
  assert(brief.includes("350"), "the desk was not given the price he settled on");
  assert(briefs.length === 0, "a desk ran before the price was settled");
});

Deno.test("the question travels into the day book, and stops being open once he answers", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const { runner } = scriptedDepartment(() => "الشغل: حاجة");
  const sent = await handleCompanyRequest({
    body: { action: "task", objective: "حملة تسويق" },
    userId: "user-1",
    store,
    runDepartment: runner,
    writeDaybook: async () => {},
    now: () => AT,
  });
  const order = sent.body.task as CompanyTaskResult;

  const view = () => buildDayView({
    day: "2026-12-14",
    orders: [orderFromTask({ task: order, company, userId: "user-1", at: AT })],
    assignments: [] as AssignmentRow[],
    departments: company.departments.map((desk) => ({ key: desk.key, name: desk.name })),
  });

  const open = view().orders[0];
  assert(open.openQuestion !== null, "the day book lost the manager's question");
  assert(open.thread?.awaiting === true, "the day book says nothing is waiting");
  assert(open.openQuestion === order.thread?.messages[order.thread.messages.length - 1].text, "a different sentence reached the day book");

  // The report reads the same day, so it says what the page says.
  const report = buildDailyReport(view());
  assert(report.text.includes(open.openQuestion as string), "the 8pm report does not carry the manager's question");
  assert(report.text.includes("محتاج قرارك"), "the question is not in the part he acts on");
});

Deno.test("the same request sent twice while it waits is one order, not two cards", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const queued: string[] = [];
  const { runner } = scriptedDepartment(() => "الشغل: حاجة");
  const send = (at: string) => handleCompanyRequest({
    body: { action: "task", objective: "اعمل عرض سعر لحملة القميص القطن الصيفي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => at,
  });

  const first = await send(AT);
  const second = await send(AT);
  const firstId = (first.body.task as CompanyTaskResult).id;
  const secondId = (second.body.task as CompanyTaskResult).id;
  assert(firstId === secondId, `the same request became two orders: ${firstId} then ${secondId}`);
  assert(store.tasks.length === 1, `the page would draw ${store.tasks.length} cards for one request`);
  assert(queued.length === 0, "a waiting order queued work");
  assert((first.body.task as CompanyTaskResult).status === "held", "the fixture did not produce a waiting order");

  // A different request the same day is still its own order.
  const other = await handleCompanyRequest({
    body: { action: "task", objective: "اكتب وصف للقميص القطن الصيفي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async ({ task }) => { queued.push(task.id); return 1; },
    writeDaybook: async () => {},
    now: () => AT,
  });
  assert((other.body.task as CompanyTaskResult).id !== firstId, "a different request was folded into the first one");
  assert(countOf(store.tasks) === 2, "the second, different request was not recorded");
});

Deno.test("an order that already ran is not folded into a new send of the same words", async () => {
  const store = memoryStore();
  const company = await companyWith(store);
  const { runner } = scriptedDepartment(() => "الشغل: خطة تسويق للشهر الجاي بالأرقام 120 جنيه.");
  const first = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    writeDaybook: async () => {},
    now: () => AT,
  });
  const done = first.body.task as CompanyTaskResult;
  assert((done.work ?? []).length > 0, "the fixture did not run a desk");

  const again = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    writeDaybook: async () => {},
    now: () => AT,
  });
  assert((again.body.task as CompanyTaskResult).id !== done.id, "a finished order swallowed a new request");
  assert(store.tasks.length === 2, "the second request was not recorded");
});
