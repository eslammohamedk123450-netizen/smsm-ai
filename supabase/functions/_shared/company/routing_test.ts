import { buildCompany, CompanyInputError } from "./roster.ts";
import { MAX_DEPARTMENTS_PER_TASK, routeCompanyTask } from "./routing.ts";

/**
 * Routing is the difference between a company and a diagram. These tests take
 * tasks he would actually type and hold the router to the department he would
 * pick himself, including the case where he would say "I'll decide that".
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "سولي", field: "متجر ملابس" });

function ownerOf(objective: string): string {
  const route = routeCompanyTask(company, objective);
  assert(route.departmentKeys.length > 0, `no department took: ${objective}`);
  return route.departmentKeys[0];
}

Deno.test("a task lands on the department that owns it", () => {
  const cases: Array<[string, string]> = [
    ["اعمل خطة تسويق للشهر الجاي", "marketing"],
    ["عرض سعر لعميل جاي من الانستجرام", "sales"],
    ["رد على شكوى عميل زعلان من التأخير", "support"],
    ["صمم لوجو وهوية بصرية للمتجر", "design"],
    ["ظبط الموقع والتطبيق وخليهم شغالين", "development"],
    ["احسب تكلفة الشحن والهامش", "accounts"],
    ["اكتب وصف وظيفي لمندوب جديد", "hr"],
    ["راجع عقد المورد والشروط", "legal"],
    ["حط جدول مواعيد للمهام اللي فاضلة", "admin"],
  ];
  for (const [objective, expected] of cases) {
    const actual = ownerOf(objective);
    assert(actual === expected, `"${objective}" went to ${actual}, expected ${expected}`);
  }
});

Deno.test("the reason names the department in his words, not a score", () => {
  const route = routeCompanyTask(company, "اعمل خطة تسويق للشهر الجاي");
  assert(route.reason.includes("التسويق"), "the reason never names the department");
  assert(!/\d+\.\d|score|0\.\d/.test(route.reason), "the reason leaks a score");
  assert(route.confidence === "high" || route.confidence === "medium", `weak confidence: ${route.confidence}`);
});

Deno.test("a task that fits nobody goes to the manager instead of a guess", () => {
  const route = routeCompanyTask(company, "اعمل حاجة كويسة للشركة");
  assert(route.triage === true, "a task that fits nobody was not triaged");
  assert(route.departmentKeys.length === 0, "a triaged task still got a department");
  assert(route.reason.includes("ماهر"), "triage does not name the manager who took it");
  assert(route.considered.length === 9, "triage does not record what was considered");
});

Deno.test("a task that needs two departments names both, owner first", () => {
  const route = routeCompanyTask(company, "اعمل خطة تسويق وموقع جديد للمتجر");
  assert(route.departmentKeys.length >= 2, `expected a collaborator, got ${route.departmentKeys.join(",")}`);
  assert(route.departmentKeys[0] === "marketing", `wrong owner: ${route.departmentKeys[0]}`);
  assert(route.departmentKeys.includes("development"), "the site half of the task was dropped");
  assert(route.reason.includes("ومعاها"), "the reason does not say a second department is on it");
});

Deno.test("no task can pull in more than three departments", () => {
  const route = routeCompanyTask(company, "تسويق ومبيعات وتصميم وتطوير وحسابات وعقود وتوظيف وجدول");
  assert(route.departmentKeys.length <= MAX_DEPARTMENTS_PER_TASK, `too many departments: ${route.departmentKeys.length}`);
});

Deno.test("an empty or enormous task is refused before anything is spent", () => {
  let threw = false;
  try {
    routeCompanyTask(company, "   ");
  } catch (error) {
    threw = error instanceof CompanyInputError;
  }
  assert(threw, "an empty task was accepted");
  let long = false;
  try {
    routeCompanyTask(company, "تسويق ".repeat(500));
  } catch (error) {
    long = error instanceof CompanyInputError;
  }
  assert(long, "a 4000-character task was accepted as one task");
});
