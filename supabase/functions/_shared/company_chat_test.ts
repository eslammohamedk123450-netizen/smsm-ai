import { assert, assertEquals } from "jsr:@std/assert";
import {
  companyActionFor,
  companyFailureLine,
  companyOrderBody,
  dayReport,
  orderAcceptedLine,
  orderObjectiveFrom,
} from "./company_chat.ts";

Deno.test("an order and a state question are told apart", () => {
  assertEquals(companyActionFor("ابعت للشركة فكرة إعلان للعيد"), "order");
  assertEquals(companyActionFor("قول للشركة تعمل خطة تسويق الأسبوع الجاي"), "order");
  assertEquals(companyActionFor("الشركة عملت ايه النهاردة؟"), "state");
  assertEquals(companyActionFor("أخبار الشركة"), "state");
  assertEquals(companyActionFor("ازيك يا سولينا"), null);
  // A question about who owns the company is answered by the identity path, not by the day book.
  assertEquals(companyActionFor("مين صاحب الشركة؟"), null);
});

Deno.test("the objective travels in his own words, and a retry is the same order", () => {
  const his = "عايز فكرة إعلان للعيد، حاجة بسيطة ودمها خفيف";
  const first = companyOrderBody(his, "req-1");
  // Only the addressing comes off the front; the rest is exactly as he wrote it.
  assertEquals(orderObjectiveFrom("ابعت للشركة فكرة إعلان للعيد"), "فكرة إعلان للعيد");
  assertEquals(orderObjectiveFrom("يا سولينا قول للشركة تعمل خطة تسويق الأسبوع الجاي"), "تعمل خطة تسويق الأسبوع الجاي");
  assertEquals(orderObjectiveFrom("عايز فكرة إعلان للعيد"), "عايز فكرة إعلان للعيد");
  const again = companyOrderBody(his, "req-1");
  assertEquals(first.objective, his);
  assertEquals(first.action, "task");
  assertEquals(JSON.stringify(first), JSON.stringify(again));
});

Deno.test("accepting an order never claims it is done", () => {
  const line = orderAcceptedLine({ route: { departmentKeys: ["marketing", "design"] } });
  assert(line.includes("بتبدأ فيها دلوقتي"), line);
  assert(!line.includes("خلصت"), line);
  assert(!line.includes("اتعملت"), line);
  const triage = orderAcceptedLine({ route: { triage: true } });
  assert(triage.includes("المدير"), triage);
});

Deno.test("the day is reported in the book's words, and held is never done", () => {
  const report = dayReport({
    counts: { orders: 2, done: 1, held: 1, running: 0, waiting: 0 },
    orders: [
      {
        time: "10:20",
        objective: "خطة تسويق",
        status: "done",
        desks: [{ departmentName: "التسويق", status: "done", did: "كتبت الخطة" }],
      },
      {
        time: "11:05",
        objective: "إعلان العيد",
        status: "held",
        desks: [{ departmentName: "التصميم", status: "held", reviewNote: "المراجع رفض الصورة" }],
      },
    ],
  }, "سولي");
  assert(report.includes("سولي:"), report);
  assert(report.includes("التسويق: خلصت"), report);
  assert(report.includes("التصميم: موقوفة (المراجع رفض الصورة)"), report);
  assert(!/التصميم: خلصت/.test(report), "a held desk was reported as finished");
});

Deno.test("a failed call says so and offers the retry, and the server's own refusal wins", () => {
  assert(companyFailureLine(null).includes("تحب أعيد المحاولة"));
  assertEquals(companyFailureLine(409), companyFailureLine(409, null));
  assert(companyFailureLine(402).includes("حد الصرف"));
  assertEquals(companyFailureLine(400, "الجملة دي مش واضحة كطلب."), "الجملة دي مش واضحة كطلب.");
});

Deno.test("the company card does not answer a company question", () => {
  // What v310 did on the first live try: «الشركة عملت ايه النهاردة؟» got the founding year and the
  // founder. The intent has to be known before the identity answer is considered.
  const state = "الشركة عملت ايه النهاردة؟";
  assertEquals(companyActionFor(state), "state");
  const order = "ابعت للشركة فكرة إعلان للعيد";
  assertEquals(companyActionFor(order), "order");
  // A question about the company itself is still the card's, and it must stay that way.
  assertEquals(companyActionFor("مين صاحب الشركة؟"), null);
  assertEquals(companyActionFor("الشركة اتأسست سنة كام؟"), null);
});
