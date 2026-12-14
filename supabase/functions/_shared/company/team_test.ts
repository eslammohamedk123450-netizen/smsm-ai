import { buildCompany } from "./roster.ts";
import { companyTeamFor } from "./team.ts";
import { divideTeamWork, validateDivision } from "../agent_team/team_run.ts";

/**
 * A company of nine is not one team. These tests hold the team to the smallest
 * set that can finish the task, and to the rule that the manager and the
 * reviewer are never given a part of the work they divide and check.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "سولي", field: "متجر ملابس" });
const objective = "اعمل خطة تسويق للشهر الجاي";

Deno.test("a one-department task is a one-member team, not nine", () => {
  const team = companyTeamFor(company, { departmentKeys: ["marketing"], objective, userId: "user-1" });
  assert(team.members.length === 1, `expected 1 member, got ${team.members.length}`);
  assert(team.members[0].role === "specialist", "the department is not the specialist");
  assert(team.members.every((member) => member.id.startsWith("dept:")), "a non-department is on the team");
});

Deno.test("the department's persona is what the agent works from", () => {
  const team = companyTeamFor(company, { departmentKeys: ["design"], objective, userId: "user-1" });
  const design = company.departments.find((department) => department.key === "design");
  assert(design, "design department missing");
  const member = team.members.find((candidate) => candidate.role === "specialist");
  assert(member?.job.includes(design.persona), "the member's job does not carry the department persona, so the brief will not either");
  assert(member?.job.startsWith(design.owns), "the member's part is not what the department owns");
  assert(member?.skills.join(",") === design.skills.join(","), "the member lost the department skills");
  assert(member?.job.includes(objective), "the member's part does not name the task");
});

Deno.test("the manager and the reviewer own no part of the work", () => {
  const team = companyTeamFor(company, { departmentKeys: ["marketing", "development"], objective, userId: "user-1" });
  const slots = divideTeamWork(team, objective);
  assert(slots.length === 2, `expected two parts, got ${slots.length}`);
  for (const slot of slots) {
    assert(slot.slotKey.startsWith("dept:"), `a non-department owns a part: ${slot.slotKey}`);
  }
  validateDivision(team, slots);
  // Officers are not members at all: the manager routes before any call is spent and the reviewer
  // reads the joined deliverable afterwards, so neither can author a part. `TeamMemberRole` only
  // admits "coordinator" and "specialist", so the check names the one officer role the type can
  // hold and every member's identity, which is how a division row is keyed.
  assert(
    !team.members.some((member) => member.role === "coordinator"),
    "the coordinator was put in the division, so it could be checking work it took part in",
  );
  for (const member of team.members) {
    assert(member.id.startsWith("dept:"), `an officer was put in the division: ${member.id}`);
  }
});

Deno.test("a department can never be handed a tool the company does not have", () => {
  const team = companyTeamFor(company, { departmentKeys: ["marketing", "accounts"], objective, userId: "user-1" });
  for (const member of team.members) {
    for (const scope of member.toolScopes) {
      assert(team.allowedToolScopes.includes(scope), `${member.name} asks for ${scope}, outside the company`);
    }
  }
  assert(team.allowedToolScopes.includes("write"), "the company cannot write anything");
});

Deno.test("the budget covers every department, the review and the join", () => {
  const one = companyTeamFor(company, { departmentKeys: ["marketing"], objective, userId: "user-1" });
  const two = companyTeamFor(company, { departmentKeys: ["marketing", "design"], objective, userId: "user-1" });
  assert(one.budgetCalls === 4, `one department should cost 4 calls, got ${one.budgetCalls}`);
  assert(two.budgetCalls === 6, `two departments should cost 6 calls, got ${two.budgetCalls}`);
});

Deno.test("the same department twice is one member", () => {
  const team = companyTeamFor(company, { departmentKeys: ["marketing", "marketing"], objective, userId: "user-1" });
  assert(team.members.length === 1, `a duplicated department made ${team.members.length} members`);
});
