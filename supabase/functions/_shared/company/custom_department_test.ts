import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore, DepartmentRunner } from "./handler.ts";
import { addDepartment, buildCompany, skillsForTypedDepartment } from "./roster.ts";
import { suggestEmployees } from "./hiring.ts";
import { routeCompanyTask } from "./routing.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/**
 * A department he types himself.
 *
 * The nine are the roster he named, and they are not every company's work. What
 * these tests hold down: a typed department is a real department (it has a lead
 * and a persona, it shows in the org, the router can land a task on it, people
 * can be hired into it), it never claims a skill it was not given, a name he
 * already has is refused rather than doubled, and the request that creates it
 * saves it before anybody is suggested for it.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * A skill a desk is born with has to be one the catalogue actually declares, and one
 * the page can name in Arabic. Either half missing is a capability that is not there:
 * a phrase like "write post" runs nothing, and it prints as «مهارة مش مسجّلة» on a desk
 * that looks able to do the work.
 *
 * The catalogue and the page's own label map are read from disk rather than imported,
 * because importing the registry drags the whole function tree (and its npm modules)
 * into a company test that needs none of it.
 */
const FAMILIES = new URL("../../ai-router/skills/families/", import.meta.url);
const PAGE = new URL("../../../../marketing/solina/company/index.html", import.meta.url);

async function catalogueIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for await (const entry of Deno.readDir(FAMILIES)) {
    if (!entry.name.endsWith(".ts") || entry.name.includes("test")) continue;
    const text = await Deno.readTextFile(new URL(entry.name, FAMILIES));
    for (const match of text.matchAll(/id:\s*"([a-z][a-z0-9_]*\.[a-z0-9_]+)"/g)) ids.add(match[1]);
  }
  return ids;
}

function pageLabels(html: string): Set<string> {
  const labels = new Set<string>();
  for (const match of html.matchAll(/'([a-z][a-z0-9_]*\.[a-z0-9_]+)':\s*'[^']*'/g)) labels.add(match[1]);
  return labels;
}

async function assertCatalogueSkill(skill: string, ids: Set<string>, labels: Set<string>): Promise<void> {
  assert(/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(skill), `not a catalogue id: ${skill}`);
  assert(ids.has(skill), `the catalogue does not declare this skill: ${skill}`);
  assert(labels.has(skill), `the page has no Arabic name for this skill: ${skill}`);
}

function memoryStore(): CompanyStore & { companies: Company[]; saved: number } {
  const companies: Company[] = [];
  const tasks: CompanyTaskResult[] = [];
  const store = {
    companies,
    saved: 0,
    listCompanies: async () => [...companies].reverse(),
    loadCompany: async (_userId: string, companyId?: string) =>
      (companyId ? companies.find((company) => company.id === companyId) : companies[companies.length - 1]) ?? null,
    saveCompany: async (_userId: string, company: Company) => {
      const saved = { ...company, id: company.id || crypto.randomUUID() };
      const at = companies.findIndex((candidate) => candidate.id === saved.id);
      if (at >= 0) companies[at] = saved;
      else companies.push(saved);
      store.saved += 1;
      return saved;
    },
    listTasks: async (_userId: string, companyId: string, limit: number) =>
      tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    saveTask: async (_userId: string, task: CompanyTaskResult) => {
      const at = tasks.findIndex((candidate) => candidate.id === task.id);
      if (at >= 0) tasks[at] = task;
      else tasks.unshift(task);
    },
  };
  return store;
}

const runner: DepartmentRunner = async () => ({ content: "الشغل جاهز.", calls: 1 });

function company(): Company {
  return buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة قهوة", id: "company-1" });
}

Deno.test("a department he types becomes a real department", async () => {
  const ids = await catalogueIds();
  const labels = pageLabels(await Deno.readTextFile(PAGE));
  const before = company();
  const after = addDepartment(before, { name: "الضيافة" });

  assert(after.departments.length === before.departments.length + 1, "the department was not added");
  const added = after.departments[after.departments.length - 1];
  assert(added.name === "الضيافة", `the name was not kept: ${added.name}`);
  assert(added.key.startsWith("dept_"), `the key is not a custom key: ${added.key}`);
  assert(added.agentName.length >= 2, "the department has no lead");
  assert(added.persona.includes("الضيافة"), "the persona does not name the department");
  assert(added.persona.includes("بيت القهوة"), "the persona does not name the company");
  assert(/[\u0600-\u06FF]/.test(added.owns), "what the department owns is not in Arabic");
  // A desk that exists and can do nothing is worse than no desk: the skills come
  // from the name it was given, and every one of them has to be a real slug.
  assert(added.skills.length > 0, "a department he typed was born unable to do anything");
  // A capability is a catalogue id or it is nothing: a human phrase like "write post"
  // is not a skill the platform can run, and the page has no Arabic name for it, so
  // the desk printed «مهارة مش مسجّلة» for work it looked able to do.
  for (const skill of added.skills) await assertCatalogueSkill(skill, ids, labels);
  assert(added.keywords.includes("الضيافه"), `the department's own name is not its routing word: ${added.keywords.join(",")}`);
  // The nine are untouched, and nothing else in the company moved.
  assert(before.departments.length === 9, "the original company was mutated");
});

Deno.test("every name a typed department can be born from gives catalogue skills", async () => {
  const ids = await catalogueIds();
  const labels = pageLabels(await Deno.readTextFile(PAGE));
  for (const name of ["الضيافة", "المحتوى", "فيديو ومونتاج", "تصميم", "بحث وتحليل", "الفواتير", "تطوير الموقع"]) {
    const skills = skillsForTypedDepartment(name);
    assert(skills.length > 0, `a department named ${name} was born unable to do anything`);
    for (const skill of skills) await assertCatalogueSkill(skill, ids, labels);
  }
});

Deno.test("a department he already has is refused, not doubled", () => {
  const once = addDepartment(company(), { name: "الضيافة" });
  let refused = "";
  try {
    addDepartment(once, { name: "الضيافه" });
  } catch (error) {
    refused = (error as Error).message;
  }
  assert(refused.includes("الضيافة"), `the refusal does not name the department: ${refused}`);
  assert(once.departments.filter((department) => department.name === "الضيافة").length === 1, "the same department was added twice");
});

Deno.test("a typed department is refused when there is nothing to name", () => {
  let refused = "";
  try {
    addDepartment(company(), { name: "!!" });
  } catch (error) {
    refused = (error as Error).message;
  }
  assert(refused.includes("اسم القسم"), `the refusal does not say what to fix: ${refused}`);
});

Deno.test("people are suggested for a department he typed, with its name in their role", () => {
  const withKitchen = addDepartment(company(), { name: "الضيافة" });
  const department = withKitchen.departments[withKitchen.departments.length - 1];
  const key = department.key;
  const offers = suggestEmployees(withKitchen, { departmentKey: key, count: 2 });

  assert(offers.length === 2, `expected two people, got ${offers.length}`);
  for (const person of offers) {
    assert(person.departmentKey === key, "a person was offered for another desk");
    assert(person.role.includes("الضيافة"), `the role is not built from the department's name: ${person.role}`);
    for (const skill of person.skills) {
      assert(department.skills.includes(skill), `a person was given a skill the department does not have: ${skill}`);
    }
    assert(/[\u0600-\u06FF]/.test(person.name), "the offered name is not Arabic");
  }
});

Deno.test("a task that names a department he typed lands on it", () => {
  const withKitchen = addDepartment(company(), { name: "الضيافة" });
  const key = withKitchen.departments[withKitchen.departments.length - 1].key;
  const route = routeCompanyTask(withKitchen, "جهز خطة للضيافة في الفرع الجديد");

  assert(!route.triage, "the task went to the manager instead of the department he typed");
  assert(route.departmentKeys[0] === key, `the task landed on ${route.departmentKeys[0]} instead of the typed department`);
});

Deno.test("asking for people in a name he typed adds the department and saves it before it suggests", async () => {
  const store = memoryStore();
  const created = await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة قهوة" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(created.status === 200, `create failed: ${created.status}`);
  const saved = created.body.company as Company;
  const savesBefore = store.saved;

  const response = await handleCompanyRequest({
    body: { action: "hiring.suggest", companyId: saved.id, departmentName: "الضيافة", count: 1 },
    userId: "user-1",
    store,
    runDepartment: runner,
  });

  assert(response.status === 200, `suggest failed: ${response.status} ${String(response.body.error ?? "")}`);
  assert(store.saved === savesBefore + 1, "the new department was not written to the company");
  const after = response.body.company as Company;
  const added = after.departments.find((department) => department.name === "الضيافة");
  assert(added, "the response does not carry the department it just made");
  const offers = response.body.suggestions as Array<{ departmentKey: string }>;
  assert(offers.length === 1, `expected one person, got ${offers.length}`);
  assert(offers[0].departmentKey === added?.key, "the person was offered for a desk the company does not have");

  // Asking again for the same name is the same department, not a second one.
  const again = await handleCompanyRequest({
    body: { action: "hiring.suggest", companyId: saved.id, departmentName: "الضيافة", count: 1 },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(again.status === 200, `the second suggest failed: ${again.status}`);
  const twice = again.body.company as Company;
  assert(
    twice.departments.filter((department) => department.name === "الضيافة").length === 1,
    "asking twice for the same department made two",
  );
});

Deno.test("a name he already has suggests for that department instead of making a twin", async () => {
  const store = memoryStore();
  const created = await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة قهوة" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  const saved = created.body.company as Company;
  const savesBefore = store.saved;
  const marketing = saved.departments.find((department) => department.name === "التسويق");

  const response = await handleCompanyRequest({
    body: { action: "hiring.suggest", companyId: saved.id, departmentName: "التسويق", count: 1 },
    userId: "user-1",
    store,
    runDepartment: runner,
  });

  assert(response.status === 200, `suggest failed: ${response.status}`);
  assert(store.saved === savesBefore, "suggesting for a department he already has wrote the company again");
  const offers = response.body.suggestions as Array<{ departmentKey: string }>;
  assert(offers[0].departmentKey === marketing?.key, "the person was offered for the wrong desk");
});

Deno.test("a department he types can do something: its skills follow its name, and never nothing", () => {
  const company = buildCompany({ name: "بيت القهوة", field: "كافيه ومحمصة" });
  const content = addDepartment(company, { name: "قسم المحتوى" });
  const added = content.departments[content.departments.length - 1];
  assert(added.skills.length > 0, "a typed department was born with no skills");
  assert(added.skills.includes("content.write_post"), `a content desk cannot write: ${added.skills.join(", ")}`);

  const odd = addDepartment(company, { name: "الضيافة" });
  const guest = odd.departments[odd.departments.length - 1];
  assert(guest.skills.length > 0, "an unmatched name still has to be able to answer");
});
