import { buildCompany, CompanyInputError, companyToolScopes, DEPARTMENT_ORDER, detectSector, departmentOf } from "./roster.ts";

/**
 * The roster is the part he will judge in one look: nine departments, each with
 * a persona that could only belong to his company. These tests hold the roster
 * to that, and hold the input rules to a sentence he can read.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertThrows(fn: () => unknown, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

Deno.test("the roster is the nine departments he named, in his order", () => {
  const company = buildCompany({ name: "سولي", field: "متجر ملابس" });
  assert(company.departments.length === 9, `expected 9 departments, got ${company.departments.length}`);
  assert(
    company.departments.map((department) => department.key).join(",") === DEPARTMENT_ORDER.join(","),
    "department order changed",
  );
  const names = company.departments.map((department) => department.name);
  for (const expected of ["التسويق", "المبيعات", "خدمة العملاء", "التصميم", "التطوير", "الحسابات", "الموارد البشرية", "العقود والقانون", "الإدارة"]) {
    assert(names.includes(expected), `missing department: ${expected}`);
  }
});

Deno.test("every department is a person with a name, and its persona is about this company", () => {
  const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
  const seen = new Set<string>();
  for (const department of company.departments) {
    assert(department.agentName.length >= 2, `${department.name} has no agent name`);
    assert(!seen.has(department.agentName), `two departments share the name ${department.agentName}`);
    seen.add(department.agentName);
    assert(department.persona.includes(company.name), `${department.name} persona never names the company`);
    assert(department.persona.includes(company.field), `${department.name} persona never names the field`);
    assert(department.persona.length >= 150, `${department.name} persona is too thin to guide anything`);
    assert(department.persona.length <= 1200, `${department.name} persona is too long to keep in a brief`);
    assert(!/undefined|null|TODO/i.test(department.persona), `${department.name} persona has a hole in it`);
  }
});

Deno.test("the field decides the market the personas talk about", () => {
  const cafe = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
  const clinic = buildCompany({ name: "عيادة النور", field: "عيادة أسنان" });
  const marketing = departmentOf(cafe, "marketing").persona;
  const clinicMarketing = departmentOf(clinic, "marketing").persona;
  assert(marketing.includes("وقت الوصول"), "a cafe's marketing persona does not talk about delivery time");
  assert(clinicMarketing.includes("مصدر"), "a clinic's marketing persona does not hold the medical line");
  assert(marketing !== clinicMarketing, "two different fields produced the same marketing persona");
});

Deno.test("the sector is read from the field, and an unknown field still works", () => {
  assert(detectSector("مطعم وكافيه") === "food", "food not detected");
  assert(detectSector("متجر ملابس") === "retail", "retail not detected");
  assert(detectSector("شركة برمجة وتطبيقات") === "tech", "tech not detected");
  assert(detectSector("عيادة أسنان") === "health", "health not detected");
  assert(detectSector("حاجة غريبة خالص") === "other", "unknown field should fall back to other");
  const company = buildCompany({ name: "شركة", field: "حاجة غريبة خالص" });
  assert(company.sector === "other", "sector not stored on the company");
});

Deno.test("a name and a field are required, and the refusal is a sentence he can act on", () => {
  assertThrows(() => buildCompany({ name: "", field: "متجر" }), "empty name accepted");
  assertThrows(() => buildCompany({ name: "!!", field: "متجر" }), "punctuation accepted as a name");
  assertThrows(() => buildCompany({ name: "سولي", field: "" }), "empty field accepted");
  assertThrows(() => buildCompany({ name: "سولي", field: "!!" }), "punctuation accepted as a field");
  assertThrows(() => buildCompany({ name: "س".repeat(200), field: "متجر" }), "overlong name accepted");
  try {
    buildCompany({ name: "", field: "متجر" });
  } catch (error) {
    assert(error instanceof CompanyInputError, "wrong error type");
    assert(/اسم الشركة/.test((error as Error).message), "the refusal does not say what to fix");
  }
});

Deno.test("every company gets its own id, and the same words still build the same roster", () => {
  const first = buildCompany({ name: "سولي", field: "متجر ملابس", now: "2026-12-13T00:00:00.000Z" });
  const second = buildCompany({ name: " سولي ", field: "متجر ملابس", now: "2026-12-13T01:00:00.000Z" });
  // The id is the company row's own uuid, not a hash of the name: two people may
  // run a company with the same name, and a company that is renamed must not
  // take its tasks with it. What stays deterministic is the roster.
  assert(first.id !== second.id, "two companies were given one id");
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(first.id), `the id is not a uuid: ${first.id}`);
  assert(first.name === second.name, "the same name cleaned to two different names");
  assert(
    JSON.stringify(first.departments) === JSON.stringify(second.departments),
    "the same name and field produced two different rosters",
  );
  const kept = buildCompany({ name: "سولي", field: "متجر ملابس", id: "0d0f6d2e-8a3b-4f4a-9a1e-3f1f0f3f9a11" });
  assert(kept.id === "0d0f6d2e-8a3b-4f4a-9a1e-3f1f0f3f9a11", "an id the store already has was replaced");
  assert(first.createdAt === "2026-12-13T00:00:00.000Z", "createdAt is not the injected clock");
});

Deno.test("a department can only claim a skill that exists and a tool the company has", () => {
  const company = buildCompany({ name: "سولي", field: "متجر ملابس" });
  const companyScopes = companyToolScopes(company);
  for (const department of company.departments) {
    assert(department.skills.length > 0, `${department.name} claims no skill`);
    for (const skill of department.skills) {
      assert(/^[a-z]+\.[a-z_]+$/.test(skill), `${department.name} claims a skill id that is not in the catalog shape: ${skill}`);
    }
    assert(department.toolScopes.length > 0, `${department.name} was given no tools`);
    for (const scope of department.toolScopes) {
      assert(companyScopes.includes(scope), `${department.name} asks for ${scope}, which the company does not have`);
    }
    assert(department.keywords.length >= 5, `${department.name} cannot be routed to`);
  }
});

Deno.test("the manager, the reviewer and the coordinator each say what they own", () => {
  const company = buildCompany({ name: "سولي", field: "متجر ملابس" });
  for (const officer of [company.manager, company.reviewer, company.coordinator]) {
    assert(officer.name.length >= 2, "an officer has no name");
    assert(officer.owns.length >= 10, "an officer does not say what it owns");
    assert(officer.persona.includes(company.name), "an officer persona never names the company");
  }
  assert(company.reviewer.persona.includes("توقف") || company.reviewer.persona.includes("ترفض"), "the reviewer never says it can refuse");
});
