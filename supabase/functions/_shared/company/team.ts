/**
 * The company's team for one task: the departments the router picked, the
 * manager and the reviewer.
 *
 * A company of nine departments is not one team. The team is the smallest set
 * that can finish this task, because every member of a team costs calls and a
 * department with no part in the task would only be writing an opinion nobody
 * asked for.
 *
 * Only the departments are members. The manager and the reviewer are officers
 * of the company, not workers: the manager routes before any call is spent and
 * the reviewer reads the joined deliverable afterwards, so neither is ever a
 * slot in the division and the one checking the work is never the one who wrote
 * it. The team runtime gives a part to every member it is handed, so an officer
 * inside the team would end up authoring a part.
 */

import { departmentOf } from "./roster.ts";
import type { Company, DepartmentKey } from "./types.ts";
import type { Team, TeamMember } from "../agent_team/types.ts";

export const MAX_DEPARTMENTS_PER_TEAM = 3;

function specialistOf(company: Company, key: DepartmentKey, objective: string): TeamMember {
  const department = departmentOf(company, key);
  return {
    id: `dept:${department.key}`,
    name: `${department.agentName} · ${department.name}`,
    role: "specialist",
    jobKey: `dept:${department.key}`,
    // The team brief carries only the job, so the persona has to be inside it
    // or the agent works without the character the page shows him.
    job: [
      department.owns,
      `شخصيتك: ${department.persona}`,
      `المطلوب في المهمة دي: ${objective.trim()}`,
    ].join(" "),
    toolScopes: [...department.toolScopes],
    skills: [...department.skills],
    maxCalls: 2,
  };
}

export function companyTeamFor(
  company: Company,
  input: { departmentKeys: DepartmentKey[]; objective: string; userId: string },
): Team {
  const keys = [...new Set(input.departmentKeys)].slice(0, MAX_DEPARTMENTS_PER_TEAM);
  if (!keys.length) throw new Error("a company team needs at least one department");

  const specialists = keys.map((key) => specialistOf(company, key, input.objective));
  const allowedToolScopes = [...new Set(specialists.flatMap((member) => member.toolScopes))];

  return {
    id: `company:${company.id}:${keys.join("+")}`,
    userId: input.userId,
    name: company.name,
    members: specialists,
    allowedToolScopes,
    // Two calls per department, one for the review, one for the join.
    budgetCalls: specialists.length * 2 + 2,
  };
}
