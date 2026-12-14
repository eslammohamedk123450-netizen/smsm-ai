/**
 * What a department sends when it runs.
 *
 * This exists so the capability is visible and testable rather than buried in a
 * fetch inside the function: a desk that is allowed to write a Word file must
 * say so in the request, and a test can read every desk's request and show which
 * ones would have acted and which would only have written prose.
 */

import type { Company } from "./types.ts";

export type DepartmentRequest = {
  message: string;
  feature_key: string;
  /** The router builds no tool surface at all unless this is "agent". */
  execution_mode: "agent";
  department: { key: string; name: string; agent: string | null };
  skills: string[];
  tool_scopes: string[];
};

export function departmentRequest(input: {
  company: Company;
  departmentKey: string;
  brief: string;
}): DepartmentRequest {
  const department = input.company.departments.find((candidate) => candidate.key === input.departmentKey);
  return {
    message: input.brief,
    feature_key: `company_${input.departmentKey}`,
    execution_mode: "agent",
    department: {
      key: input.departmentKey,
      name: department?.name ?? input.departmentKey,
      agent: department?.agentName ?? null,
    },
    skills: department?.skills ?? [],
    tool_scopes: department?.toolScopes ?? [],
  };
}
