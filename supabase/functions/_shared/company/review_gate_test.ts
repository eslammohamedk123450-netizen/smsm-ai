import { buildCompany } from "./roster.ts";
import { reviewCompanyWork } from "./review_gate.ts";
import type { JoinedResult, MemberOutcome } from "../agent_team/types.ts";

/**
 * The reviewer is the only thing between a department and him, so every check
 * here is a defect that was actually seen in work like this: a price that was
 * asked for and never written, a placeholder left in, a formal reply to a
 * request for Egyptian, two prices in one page, a department that never
 * answered, and a technical name leaking into the text.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "سولي", field: "متجر ملابس" });

function outcome(content: string, memberId = "dept:marketing", memberName = "سلمى · التسويق"): MemberOutcome {
  return {
    memberId,
    memberName,
    slotKey: memberId,
    status: content ? "completed" : "failed",
    content,
    calls: 1,
    artifactKey: memberId,
  };
}

function joined(body: string): JoinedResult {
  return { title: "مهمة", body, answer: body, attribution: [], caveat: null };
}

Deno.test("clean work passes, and the line says who read it", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    joined: joined("خطة الشهر: 3 منشورات في الأسبوع، أولها عن العرض الجديد، والقياس على عدد الرسائل."),
    outcomes: [outcome("خطة الشهر: 3 منشورات في الأسبوع، أولها عن العرض الجديد، والقياس على عدد الرسائل.")],
  });
  assert(verdict.verdict === "approve", `expected approve, got ${verdict.verdict}`);
  assert(verdict.line.includes(company.reviewer.name), "the approve line does not name the reviewer");
  assert(verdict.findings.length === 0, "a clean deliverable produced findings");
});

Deno.test("a placeholder left in the text is refused", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل خطة تسويق",
    joined: joined("خطة الشهر: منشورات عن [اسم المنتج]، والقياس على الرسائل."),
    outcomes: [outcome("خطة الشهر: منشورات عن [اسم المنتج]، والقياس على الرسائل.")],
  });
  assert(verdict.verdict === "revise", "a placeholder was accepted");
  assert(verdict.findings.some((finding) => finding.code === "placeholder"), "the placeholder was not named");
});

Deno.test("a price that was asked for and never written is refused", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "قولي سعر الباكدج الشهري",
    joined: joined("الباكدج الشهري فيه منشورات وإدارة صفحات."),
    outcomes: [outcome("الباكدج الشهري فيه منشورات وإدارة صفحات.")],
  });
  assert(verdict.verdict === "revise", "a missing price was accepted");
  assert(verdict.findings.some((finding) => finding.code === "missing_price"), "the missing price was not named");
});

Deno.test("a delivery template cannot pass the reviewer", () => {
  // The shape a desk actually returned on 14 Dec: every fact left as a blank for someone else.
  const template = [
    "السعر: [الرقم] جنيه للقطعة.",
    "الوزن: [الوزن] جم/م².",
    "المقاسات: [القائمة].",
    "اللي محتاج حد ينفذه: تعبئة الأسعار والأرقام الفعلية.",
  ].join("\n");
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام",
    joined: joined(template),
    outcomes: [outcome(template)],
  });
  assert(verdict.verdict === "revise", "a form with empty places was accepted as a delivery");
  assert(verdict.findings.some((finding) => finding.code === "placeholder"), "the empty places were not named");
});

Deno.test("a price written in Arabic-Indic digits is a price", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اقترح سعر للمنتج بالأرقام واكتب وصف قصير له",
    joined: joined("السعر المقترح ١٢٠ جنيه للقطعة، والوصف: قميص قطن صيفي خفيف."),
    outcomes: [outcome("السعر المقترح ١٢٠ جنيه للقطعة، والوصف: قميص قطن صيفي خفيف.")],
  });
  assert(verdict.verdict === "approve", "a price written in Arabic-Indic digits was held as missing");
});

Deno.test("two prices written in Arabic-Indic digits are still a contradiction", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر للباكدج",
    joined: joined("الشهري ١٥٠٠ جنيه، والسنوي ١٢٠٠٠ جنيه."),
    outcomes: [outcome("الشهري ١٥٠٠ جنيه، والسنوي ١٢٠٠٠ جنيه.")],
  });
  assert(verdict.findings.some((finding) => finding.code === "contradiction"), "two Arabic-Indic prices were accepted as one");
});

Deno.test("a number that is not a price is not a price", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "قولي سعر الباكدج الشهري",
    joined: joined("الباكدج فيه 4 منشورات وإدارة صفحة ورد على الرسائل."),
    outcomes: [outcome("الباكدج فيه 4 منشورات وإدارة صفحة ورد على الرسائل.")],
  });
  assert(verdict.verdict === "revise", "a count was accepted as a price");
  assert(verdict.findings.some((finding) => finding.code === "missing_price"), "the missing price was not named");
});

Deno.test("formal Arabic is refused when he asked for Egyptian", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اكتب الرد بالعامية المصرية",
    joined: joined("يرجى منكم العلم بأنه يمكنكم التواصل معنا في أي وقت."),
    outcomes: [outcome("يرجى منكم العلم بأنه يمكنكم التواصل معنا في أي وقت.")],
  });
  assert(verdict.verdict === "revise", "formal Arabic passed a request for Egyptian");
  assert(verdict.findings.some((finding) => finding.code === "dialect"), "the dialect mismatch was not named");
});

Deno.test("one price with its reasoning is one price, not a contradiction", () => {
  // The delivery that came back on 14 Dec, in the words it came back in. The market range is how the
  // desk justifies the offer, and holding that would hold every honest offer he ever gets.
  const body = [
    "الخطة:",
    "أحدد سعر للقطعة على أساس الخامة والموسم، وأكتب وصف قصير يقول الخامة والمقاسات.",
    "الشغل:",
    "السعر المقترح: 120 جنيه (مقترح لأن سعر القطن الصيفي في السوق المصري بين 100 و150 جنيه)، والوزن 180 جم/م²، والمقاسات من M لـ XL، والتسليم في 5 أيام، والكمية 50 قطعة.",
    "اللي محتاج حد ينفذه: تعبئة الطلب ونشره على صفحة المتجر.",
  ].join("\n");
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام",
    joined: joined(body),
    outcomes: [outcome(body)],
  });
  assert(verdict.verdict === "approve", `one price with its reason was held: ${JSON.stringify(verdict.findings)}`);
});

Deno.test("a market range outside the brackets is still not a second offer", () => {
  const body = "السعر المقترح 120 جنيه للقطعة، وسعر السوق بين 100 و150 جنيه، والوصف: قميص قطن صيفي خفيف.";
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام",
    joined: joined(body),
    outcomes: [outcome(body)],
  });
  assert(verdict.verdict === "approve", `a market range was read as a second price: ${JSON.stringify(verdict.findings)}`);
});

Deno.test("two prices offered as its own is a contradiction, not a choice", () => {
  const body = "السعر 120 جنيه للقطعة. السعر النهائي 150 جنيه للقطعة. الوصف: قميص قطن صيفي خفيف.";
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر لقميص قطن صيفي واكتب وصف قصير له بالأرقام",
    joined: joined(body),
    outcomes: [outcome(body)],
  });
  assert(verdict.findings.some((finding) => finding.code === "contradiction"), "two competing offers were accepted as one");
});

Deno.test("two prices in one deliverable is a contradiction, not a choice", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل عرض سعر للباكدج",
    joined: joined("الباكدج الشهري بـ 1500 جنيه، والسنوي بـ 12000 جنيه."),
    outcomes: [outcome("الباكدج الشهري بـ 1500 جنيه، والسنوي بـ 12000 جنيه.")],
  });
  assert(verdict.findings.some((finding) => finding.code === "contradiction"), "two prices were accepted as one");
});

Deno.test("a department that never answered stops the delivery", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "خطة تسويق وموقع",
    joined: joined("خطة التسويق جاهزة."),
    outcomes: [outcome("خطة التسويق جاهزة."), outcome("", "dept:development", "يوسف · التطوير")],
  });
  assert(verdict.verdict === "revise", "a missing department was accepted");
  const empty = verdict.findings.find((finding) => finding.code === "empty_part");
  assert(empty, "the missing department was not named");
  assert(empty.note.includes("يوسف"), "the finding does not say who did not answer");
});

Deno.test("a technical name from inside the system is refused", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل خطة تسويق",
    joined: joined("الشغل اتسجل على slotKey dept:marketing وخلص."),
    outcomes: [outcome("الشغل اتسجل على slotKey dept:marketing وخلص.")],
  });
  assert(verdict.findings.some((finding) => finding.code === "internal_leak"), "an internal name leaked to him");
});

Deno.test("the refusal is one line he can act on, and it names the reviewer", () => {
  const verdict = reviewCompanyWork({
    company,
    objective: "اعمل خطة تسويق",
    joined: joined("TODO"),
    outcomes: [outcome("TODO")],
  });
  assert(verdict.line.includes(company.reviewer.name), "the refusal does not say who stopped it");
  assert(verdict.line.split("\n").length === 1, "the refusal is more than one line");
});
