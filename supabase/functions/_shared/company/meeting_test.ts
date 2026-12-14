import { meetingFor } from "./meeting.ts";
import { buildCompany } from "./roster.ts";
import type { DayBook, DayDesk, DayOrder } from "./daybook.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });

function desk(overrides: Partial<DayDesk> = {}): DayDesk {
  return {
    id: "task_1:marketing", orderId: "task_1", companyId: company.id, userId: "u", day: "2026-12-14",
    departmentKey: "marketing", departmentName: "التسويق", agentName: "سلمى",
    brief: "", organised: null, did: "خطة.", status: "done", reviewNote: null, reviewLine: null, reviewCodes: [],
    startedAt: null, finishedAt: null, durationMs: null, departmentOrder: 0, ...overrides,
  };
}

function order(overrides: Partial<DayOrder> = {}): DayOrder {
  return {
    id: "task_1", objective: "اعمل عرض سعر", managerNote: "ماهر: المبيعات.", reviewLine: null,
    status: "working", createdAt: "2026-12-14T18:00:00.000Z", time: "20:00", closedAt: null,
    openQuestion: null, askedTimes: 1, askedLine: null, desks: [desk()], ...overrides,
  };
}

function day(orders: DayOrder[]): DayBook {
  return { day: "2026-12-14", headline: "النهاردة.", counts: { orders: orders.length, done: 0, held: 0, running: 0, waiting: 0 }, orders, idleDesks: [] };
}

Deno.test("an empty room says so, and still seats the officers who are always there", () => {
  const meeting = meetingFor(company, day([order({ status: "working" }), order({ id: "task_2", status: "done" })]));
  assert(!meeting.live, "a room with nothing to decide is shown as live");
  assert(meeting.order === null, "an empty room points at an order");
  assert(meeting.line.includes("مفيش اجتماع"), `the empty room does not say so: ${meeting.line}`);
  assert(meeting.seats.length === 3, `expected the three officers, got ${meeting.seats.length}`);
});

Deno.test("a stopped delivery brings its department into the room, with the reviewer's reason", () => {
  const held = order({
    status: "held",
    desks: [desk({ status: "held", reviewNote: "الطلب فيه سعر والتسليم مفيهوش رقم." })],
  });
  const meeting = meetingFor(company, day([held]));
  assert(meeting.live, "a held order did not open the room");
  assert(meeting.order?.id === held.id, "the room is about another order");
  assert(meeting.seats.length === 4, `expected three officers and the department, got ${meeting.seats.length}`);
  const seat = meeting.seats[3];
  assert(seat.role === "department" && seat.name === "سلمى", `wrong department seat: ${seat.name}`);
  assert(seat.why.includes("الطلب فيه سعر"), `the seat does not carry the reason: ${seat.why}`);
});

Deno.test("an order the manager took opens the room with no department seated", () => {
  const triage = order({ status: "triage", desks: [] });
  const meeting = meetingFor(company, day([triage]));
  assert(meeting.live && meeting.seats.length === 3, "a triaged order seated a department");
  assert(meeting.line.includes("مفيهوش قسم واضح"), `the reason is missing: ${meeting.line}`);
});

Deno.test("a department he typed himself sits in the room like the nine", () => {
  const typed = order({
    status: "held",
    desks: [desk({ departmentKey: "content" as never, departmentName: "المحتوى", agentName: "حسن", status: "held", reviewNote: "مفيش مصادر." })],
  });
  const meeting = meetingFor(company, day([typed]));
  const seat = meeting.seats.find((candidate) => candidate.role === "department");
  assert(seat?.departmentName === "المحتوى" && seat.name === "حسن", `a typed department was dropped: ${JSON.stringify(seat)}`);
});

Deno.test("the room is about the latest open order, not an older one already settled", () => {
  const older = order({ id: "task_old", status: "held", time: "09:00" });
  const newer = order({ id: "task_new", status: "triage", time: "21:00", desks: [] });
  const meeting = meetingFor(company, day([older, newer]));
  assert(meeting.order?.id === "task_new", `the room went back to ${meeting.order?.id}`);
});
