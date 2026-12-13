import { buildCompany } from "./roster.ts";
import { addEmployeeSkill, employeeFor, employeesOf, hireEmployee, hiredIn, suggestEmployees, teamLine } from "./hiring.ts";
import { partObjective } from "./dispatch.ts";
import { CompanyInputError } from "./roster.ts";
import type { Company } from "./types.ts";

/**
 * Hiring: he says how many people and what for, gets names, roles and skills to
 * pick from, and hires. These tests hold the parts that would otherwise be
 * quietly wrong: a suggestion that changes every time he looks, a hire that
 * moves the org instead of adding a person, a brief that names the lead when
 * someone else is doing the work, and a skill added to someone in another
 * company.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function company(name = "بيت القهوة"): Company {
  return buildCompany({ name, field: "كافيه ومحمصة" });
}

function throws(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was refused");
}

Deno.test("a suggestion is the same list every time, inside the desk it is for", () => {
  // The same company row, asked twice: a suggestion that changed on every page
  // load would be a list he cannot decide on.
  const cafe = company();
  const first = suggestEmployees(cafe, { departmentKey: "marketing", count: 2 });
  const again = suggestEmployees(cafe, { departmentKey: "marketing", count: 2 });
  assert(first.length === 2, `asked for 2, got ${first.length}`);
  assert(JSON.stringify(first) === JSON.stringify(again), "the same request produced a different list");
  for (const person of first) {
    assert(person.departmentKey === "marketing", "a suggestion landed in another department");
    assert(person.status === "suggested", "a suggestion arrived already hired");
    assert(person.name.length >= 2, "a suggestion has no name");
    assert(person.role.length >= 3, "a suggestion has no role");
    assert(person.skills.length > 0, "a suggestion has no skills");
    assert(person.skills.every((skill) => /^[a-z]+\.[a-z_]+$/.test(skill)), `a skill id is not in the catalog shape: ${person.skills}`);
  }
  assert(first[0].name !== first[1].name, "two suggestions are the same person");
  const leads = new Set([
    cafe.manager.name,
    cafe.reviewer.name,
    cafe.coordinator.name,
    ...cafe.departments.map((department) => department.agentName),
  ]);
  for (const person of first) {
    assert(!leads.has(person.name), `a suggestion was offered with the lead's name: ${person.name}`);
  }
});

Deno.test("hiring adds a person and leaves the org alone", () => {
  const before = company();
  const [offer] = suggestEmployees(before, { departmentKey: "design", count: 1 });
  const after = hireEmployee(before, { employee: offer, at: "2026-12-13T10:00:00.000Z" });
  assert(after.departments.length === before.departments.length, "hiring changed the departments");
  assert(
    JSON.stringify(after.departments) === JSON.stringify(before.departments),
    "hiring rewrote a department",
  );
  assert(hiredIn(after).length === 1, "the hire is not on the payroll");
  assert(employeesOf(before).length === 0, "hiring mutated the company it was given");
  const hire = hiredIn(after)[0];
  assert(hire.status === "hired" && hire.hiredAt === "2026-12-13T10:00:00.000Z", "the hire has no start");
  assert(employeeFor(after, "design")?.id === hire.id, "the desk does not know its person");
});

Deno.test("a hire with no name, or no department, is refused in his words", () => {
  const base = company();
  const nameless = throws(() => hireEmployee(base, { employee: { departmentKey: "design", name: "  " } }));
  assert(nameless instanceof CompanyInputError, "wrong error type");
  assert(/اسم الموظف/.test(nameless.message), "the refusal does not ask for a name");

  const homeless = throws(() => hireEmployee(base, { employee: { name: "مريم" } }));
  assert(/القسم/.test(homeless.message), "the refusal does not ask for the department");

  const unknownDesk = throws(() => hireEmployee(base, { employee: { name: "مريم", departmentKey: "kitchen" as never } }));
  assert(unknownDesk instanceof CompanyInputError, "an unknown department was accepted");
});

Deno.test("the same person cannot be hired twice into the same desk", () => {
  const base = company();
  const once = hireEmployee(base, { employee: { name: "مريم", departmentKey: "design" } });
  const twice = throws(() => hireEmployee(once, { employee: { name: " مريم ", departmentKey: "design" } }));
  assert(/متوظف/.test(twice.message), "a second identical hire was accepted");
  const elsewhere = hireEmployee(once, { employee: { name: "مريم", departmentKey: "sales" } });
  assert(hiredIn(elsewhere).length === 2, "the same name in another desk was refused");
});

Deno.test("a skill can be added to a hire, and only to a hire in this company", () => {
  const base = company();
  const withHire = hireEmployee(base, { employee: { name: "يوسف", departmentKey: "development", skills: ["site.build_page"] } });
  const id = hiredIn(withHire)[0].id;
  const withSkill = addEmployeeSkill(withHire, { employeeId: id, skill: "code.review" });
  assert(employeeFor(withSkill, "development")?.skills.includes("code.review"), "the skill was not added");
  const twice = addEmployeeSkill(withSkill, { employeeId: id, skill: "code.review" });
  assert(employeeFor(twice, "development")?.skills.filter((skill) => skill === "code.review").length === 1, "the skill was added twice");

  const other = hireEmployee(company("استوديو نور"), { employee: { name: "مريم", departmentKey: "design" } });
  const otherId = hiredIn(other)[0].id;
  const crossed = throws(() => addEmployeeSkill(withSkill, { employeeId: otherId, skill: "design.page_layout" }));
  assert(/مش موجود/.test(crossed.message), "another company's employee was reachable");
});

Deno.test("the brief names the person doing the part, not the lead, once someone is hired", () => {
  const base = company();
  const leadBrief = partObjective(base, "marketing", "اعمل خطة الشهر");
  assert(leadBrief.includes(base.departments.find((d) => d.key === "marketing")!.agentName), "with nobody hired the lead does not write the part");

  const withHire = hireEmployee(base, { employee: { name: "هبة", role: "مسؤول محتوى", departmentKey: "marketing" } });
  const hireBrief = partObjective(withHire, "marketing", "اعمل خطة الشهر");
  assert(hireBrief.includes("هبة"), "the brief does not name the hired person");
  assert(hireBrief.includes("مسؤول محتوى"), "the brief does not name the role");
  assert(hireBrief.includes(base.name), "the brief lost the company");
  assert(!hireBrief.includes("إنت " + base.departments.find((d) => d.key === "marketing")!.agentName), "the brief still addresses the lead");
});

Deno.test("two companies keep their own people", () => {
  const cafe = hireEmployee(company("بيت القهوة"), { employee: { name: "هبة", departmentKey: "marketing" } });
  const studio = hireEmployee(company("استوديو نور"), { employee: { name: "مريم", departmentKey: "design" } });
  assert(hiredIn(cafe).length === 1 && hiredIn(studio).length === 1, "a company lost its hire");
  assert(hiredIn(cafe)[0].name === "هبة" && hiredIn(studio)[0].name === "مريم", "the companies share a person");
  assert(teamLine(cafe, "design") === "مفيش حد متوظف في القسم ده لسه.", "the cafe claims the studio's designer");
  assert(teamLine(studio, "design").includes("مريم"), "the studio cannot see its own designer");
});
