import { departmentRequest } from "./department_request.ts";
import { addDepartment, buildCompany } from "./roster.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "AD", field: "تسويق" });

Deno.test("every desk asks to run as an agent, with its own skills and scopes", () => {
  let acting = 0;
  for (const department of company.departments) {
    const request = departmentRequest({ company, departmentKey: department.key, brief: "بريف" });
    assert(request.execution_mode === "agent", `${department.name} would run with no tools at all`);
    assert(request.skills.length > 0, `${department.name} would run with no skills`);
    assert(request.tool_scopes.length > 0, `${department.name} would run with no scopes`);
    assert(request.department.name === department.name, `${department.name} does not name itself in the request`);
    if (request.skills.some((skill) => skill !== "write post")) acting += 1;
  }
  assert(acting === company.departments.length, `only ${acting} of ${company.departments.length} desks can do more than write`);
});

Deno.test("a department he typed runs with the skills it was given, not an empty request", () => {
  const withContent = addDepartment(company, { name: "قسم المحتوى" });
  const typed = withContent.departments[withContent.departments.length - 1];
  const request = departmentRequest({ company: withContent, departmentKey: typed.key, brief: "بريف" });
  assert(request.execution_mode === "agent", "a typed desk would run with no tools");
  assert(request.skills.length > 0, `a typed desk sent no skills: ${request.skills.join(",")}`);
  assert(request.department.agent === typed.agentName, "the request does not carry the desk's person");
});

Deno.test("a desk the company does not have still sends a valid request rather than crashing", () => {
  const request = departmentRequest({ company, departmentKey: "missing_desk", brief: "بريف" });
  assert(request.execution_mode === "agent", "an unknown desk produced no execution mode");
  assert(Array.isArray(request.skills), "an unknown desk produced no skills field");
  assert(request.department.key === "missing_desk", "the key was lost");
});
