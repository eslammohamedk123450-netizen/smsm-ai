/**
 * Hiring: the people who sit at a desk.
 *
 * The roster gives a company nine departments and a lead for each. That is the
 * org, not the staff: he asked to say how many people he needs and what for, be
 * offered names, roles and skills, pick, and hire - and to add people and skills
 * himself afterwards.
 *
 * So a hire is an employee inside a department, and nothing else moves: the
 * department keeps its lead, routing still lands on a department, and the brief
 * for that desk names the person who is actually doing the part. Two companies
 * never share an employee because the employee lives in the company's own
 * roster, and the roster is the row.
 *
 * Nothing here calls a model. A suggestion is derived from the company, the
 * department and how many people he asked for, so the same request gives the
 * same people: a suggestion he can read and argue with, not a different list
 * every time he opens the page.
 */

import { fingerprint } from "./text.ts";
import { CompanyInputError, departmentOf } from "./roster.ts";
import type { Company, Department, DepartmentKey } from "./types.ts";

export type Employee = {
  id: string;
  /** The person's name, in his words. */
  name: string;
  /** What they do: "مسؤول محتوى", not the department's name. */
  role: string;
  departmentKey: DepartmentKey;
  /** Real skill ids from the catalog. Never invented here. */
  skills: string[];
  /** Suggested people are offered; hired people are on the payroll. */
  status: "suggested" | "hired";
  hiredAt: string | null;
};

/** A company holds its own people; the field is absent on a company made before hiring existed. */
export function employeesOf(company: Company, departmentKey?: DepartmentKey): Employee[] {
  const people = company.employees ?? [];
  return departmentKey ? people.filter((person) => person.departmentKey === departmentKey) : people;
}

export function hiredIn(company: Company, departmentKey?: DepartmentKey): Employee[] {
  return employeesOf(company, departmentKey).filter((person) => person.status === "hired");
}

/** The person who does a department's part: the first hired, or none. */
export function employeeFor(company: Company, departmentKey: DepartmentKey): Employee | null {
  return hiredIn(company, departmentKey)[0] ?? null;
}

/**
 * Names and roles to offer. Deterministic on (company, department, index), so
 * two people asking the same company for the same desk see the same list.
 */
const NAMES = [
  "مريم", "أحمد", "سلمى", "يوسف", "نور", "كريم", "هبة", "طارق",
  "دينا", "شريف", "ياسمين", "عمرو", "رانيا", "مصطفى", "منى", "خالد",
];

const ROLES: Record<DepartmentKey, string[]> = {
  marketing: ["مسؤول محتوى", "مسؤول إعلانات", "كاتب محتوى"],
  sales: ["مسؤول مبيعات", "مسؤول حسابات عملاء", "مسؤول عروض أسعار"],
  support: ["مسؤول دعم", "مسؤول رد على الرسائل", "مسؤول شكاوى"],
  design: ["مصمم جرافيك", "مصمم واجهات", "منتج محتوى بصري"],
  development: ["مطور واجهات", "مطور باك اند", "مطور اختبارات"],
  accounts: ["محاسب", "مسؤول تكاليف", "مسؤول فواتير"],
  hr: ["مسؤول توظيف", "مسؤول شؤون موظفين"],
  legal: ["مسؤول عقود", "مسؤول مراجعة قانونية"],
  admin: ["مسؤول إداري", "منسق مواعيد"],
};

/** Skills a desk can hand a new person beyond what the department already claims. */
const EXTRA_SKILLS: Record<DepartmentKey, string[]> = {
  marketing: ["content.write_post", "content.plan_month"],
  sales: ["sales.price_offer", "sales.follow_up"],
  support: ["support.reply_message", "support.complaint_reply"],
  design: ["design.social_post", "design.page_layout"],
  development: ["site.build_page", "code.review"],
  accounts: ["document.excel", "accounts.cost_sheet"],
  hr: ["document.job_post", "document.excel"],
  legal: ["document.contract_review", "document.pdf"],
  admin: ["document.excel", "calendar.plan_week"],
};

function pick<T>(list: T[], seed: number): T {
  return list[seed % list.length];
}

/**
 * What a desk can call its people. A department he typed himself has no entry
 * in the tables above, and its roles are made from its own name rather than
 * from a department it is not.
 */
function rolesFor(department: Department): string[] {
  const known = ROLES[department.key];
  return known && known.length ? known : [`مسؤول ${department.name}`, `عضو ${department.name}`, `متابع ${department.name}`];
}

/** Catalog skills a desk can hand a new person. A department he typed claims none. */
function extraSkillsFor(department: Department): string[] {
  return EXTRA_SKILLS[department.key] ?? [];
}

/**
 * The people to offer for one desk. `count` is how many he said he needs; a
 * request for more than the pools hold wraps rather than failing, because a
 * repeated name is obvious and an empty list is not.
 */
export function suggestEmployees(
  company: Company,
  input: { departmentKey: DepartmentKey; count?: number; at?: string },
): Employee[] {
  const department = departmentOf(company, input.departmentKey);
  const count = Math.max(1, Math.min(Number(input.count) || 1, 6));
  const at = input.at ?? new Date().toISOString();
  // The lead and the officers already have names in this company. Offering a
  // person with the same name as the lead makes "who did this" unanswerable,
  // so those names are out before the pool is read.
  const reserved = new Set([
    company.manager.name,
    company.reviewer.name,
    company.coordinator.name,
    ...company.departments.map((candidate) => candidate.agentName),
  ]);
  const taken = new Set([...employeesOf(company).map((person) => person.name), ...reserved]);
  const out: Employee[] = [];

  for (let index = 0; index < count; index += 1) {
    const seed = parseInt(fingerprint(`${company.id}|${department.key}|${index}`), 16);
    let name = pick(NAMES, seed + index);
    let bump = 0;
    while (taken.has(name) && bump < NAMES.length) {
      bump += 1;
      name = pick(NAMES, seed + index + bump);
    }
    taken.add(name);
    const skills = [
      ...department.skills.slice(0, 2),
      ...extraSkillsFor(department).slice(0, 1),
    ];
    out.push({
      id: `emp_${fingerprint(`${company.id}|${department.key}|${index}|${name}`)}`,
      name,
      role: pick(rolesFor(department), seed + index),
      departmentKey: department.key,
      skills: [...new Set(skills)],
      status: "suggested",
      hiredAt: null,
    });
  }
  return out;
}

function clean(text: unknown): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Hire one of the suggestions, or a person he typed himself.
 *
 * The employee joins the company's roster and nothing else changes: the
 * department keeps its lead, the routing keeps landing on the department, and
 * the person is who the brief names when that desk works.
 */
export function hireEmployee(
  company: Company,
  input: { employee: Partial<Employee>; at?: string },
): Company {
  const at = input.at ?? new Date().toISOString();
  const name = clean(input.employee.name);
  if (name.length < 2) throw new CompanyInputError("اكتب اسم الموظف الأول.");
  const departmentKey = input.employee.departmentKey as DepartmentKey | undefined;
  if (!departmentKey) throw new CompanyInputError("اختار القسم اللي الموظف هيشتغل فيه.");
  const department = departmentOf(company, departmentKey);

  const existing = employeesOf(company).find(
    (person) => person.status === "hired" && person.name === name && person.departmentKey === departmentKey,
  );
  if (existing) throw new CompanyInputError(`${name} متوظف في ${department.name} خلاص.`);

  const role = clean(input.employee.role) || `عضو ${department.name}`;
  const skills = Array.isArray(input.employee.skills)
    ? [...new Set(input.employee.skills.map((skill) => clean(skill)).filter(Boolean))]
    : [];

  const employee: Employee = {
    id: input.employee.id && clean(input.employee.id)
      ? clean(input.employee.id)
      : `emp_${fingerprint(`${company.id}|${departmentKey}|${name}|${at}`)}`,
    name,
    role,
    departmentKey,
    skills,
    status: "hired",
    hiredAt: at,
  };

  const people = employeesOf(company).filter((person) => person.id !== employee.id);
  return { ...company, employees: [...people, employee] };
}

/** Give a hired person one more skill. Unknown employees are refused, not created. */
export function addEmployeeSkill(company: Company, input: { employeeId: string; skill: string }): Company {
  const skill = clean(input.skill);
  if (!skill) throw new CompanyInputError("اكتب المهارة الأول.");
  const people = employeesOf(company);
  const at = people.findIndex((person) => person.id === input.employeeId);
  if (at < 0) throw new CompanyInputError("الموظف ده مش موجود في الشركة دي.");
  const person = people[at];
  const next = { ...person, skills: [...new Set([...person.skills, skill])] };
  const updated = [...people];
  updated[at] = next;
  return { ...company, employees: updated };
}

/** What the page shows under a department: who is hired there, and who is only offered. */
export function teamLine(company: Company, departmentKey: DepartmentKey): string {
  const hired = hiredIn(company, departmentKey);
  if (!hired.length) return "مفيش حد متوظف في القسم ده لسه.";
  return `${hired.length} متوظف: ${hired.map((person) => `${person.name} (${person.role})`).join("، ")}`;
}
