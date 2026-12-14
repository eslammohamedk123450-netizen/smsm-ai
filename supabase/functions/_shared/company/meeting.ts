/**
 * The meeting room: who is in it, and whether it is in use.
 *
 * The room is not decoration and it is not always busy. A meeting is live when
 * there is one order the officers have to settle together - the manager took it
 * because no department fitted, or the reviewer stopped the delivery - and the
 * departments that own that order sit in it. With no such order the room is
 * empty and says so, which is the honest state for most of the day.
 *
 * Everything here is derived from the day book the page already renders, so the
 * room cannot show a meeting the day does not have.
 */

import type { Company, DepartmentKey } from "./types.ts";
import type { DayBook, DayOrder } from "./daybook.ts";

export type MeetingSeat = {
  role: "manager" | "reviewer" | "coordinator" | "department";
  name: string;
  departmentKey?: DepartmentKey;
  departmentName?: string;
  /** Why this seat is in the room, in one line. */
  why: string;
};

export type Meeting = {
  live: boolean;
  /** One line he reads either way: what is being decided, or why the room is empty. */
  line: string;
  order: { id: string; objective: string; status: DayOrder["status"]; time: string } | null;
  seats: MeetingSeat[];
};

/** An order the officers settle together: taken by the manager, or stopped by the reviewer. */
function needsTheRoom(order: DayOrder): boolean {
  return order.status === "triage" || order.status === "held";
}

export function meetingFor(company: Company, day: DayBook): Meeting {
  const officers: MeetingSeat[] = [
    { role: "manager", name: company.manager.name, why: "اللي بيوزّع الشغل ويقرر لما مفيش قسم واضح." },
    { role: "reviewer", name: company.reviewer.name, why: "اللي بيقرا التسليم قبل ما يوصلك، وبيقدر يوقفه." },
    { role: "coordinator", name: company.coordinator.name, why: "اللي بيمنع قسمين يكتبوا نفس الحاجة." },
  ];

  // The latest order that needs the room is the one being decided: a day can
  // hold several, and the room is about the open one.
  const open = [...day.orders].reverse().find(needsTheRoom) ?? null;
  if (!open) {
    return {
      live: false,
      line: "مفيش اجتماع شغال دلوقتي: كل أمر النهاردة إما ماشي في قسمه أو خلص.",
      order: null,
      seats: officers.map((seat) => ({ ...seat, why: `${seat.why} (في القاعة لما يبقى فيه قرار)` })),
    };
  }

  const departments = open.desks.map((desk) => ({
    role: "department" as const,
    name: desk.agentName,
    departmentKey: desk.departmentKey,
    departmentName: desk.departmentName,
    why: desk.status === "held"
      ? `شغله موقوف: ${desk.reviewNote ?? "مفيش سبب متسجل عند المراجع"}.`
      : "الأمر في إيده ومحتاج قرار من فوق.",
  }));

  const reason = open.status === "held"
    ? `التسليم اتوقف عند المراجع في «${open.objective}»، والقرار محتاج المدير.`
    : `«${open.objective}» مفيهوش قسم واضح، فالمدير خده وهو محتاج قرار.`;

  return {
    live: true,
    line: reason,
    order: { id: open.id, objective: open.objective, status: open.status, time: open.time },
    seats: [...officers, ...departments],
  };
}
