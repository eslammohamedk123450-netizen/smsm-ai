/**
 * Which department owns this task.
 *
 * Routing is deterministic on purpose. A model that picks the department can
 * pick a different one on a rerun and cannot be argued with; a keyword score
 * can be read, tested, and corrected in one line when it is wrong. When
 * nothing scores, the router does not guess: the task goes to the manager,
 * because a task parked with the wrong department is worse than one waiting
 * for a person to decide.
 */

import { normalizeText } from "./text.ts";
import { CompanyInputError } from "./roster.ts";
import type { Company, DepartmentKey, RouteConfidence, RouteDecision } from "./types.ts";

/** A second department joins only if it scores this share of the owner's score. */
export const COLLABORATOR_RATIO = 0.6;
/** Owner plus at most two collaborators. A task touching everything touches nothing. */
export const MAX_DEPARTMENTS_PER_TASK = 3;

export type DepartmentScore = { key: DepartmentKey; score: number; matched: string[] };

function matchesKeyword(tokens: string[], objective: string, needle: string): boolean {
  if (needle.includes(" ")) return objective.includes(needle);
  // Latin words are matched whole: "app" must not match inside "happy".
  if (/^[a-z0-9]+$/.test(needle)) {
    return tokens.some((token) => token === needle || token === `${needle}s`);
  }
  // Arabic carries its prefixes on the word: "الموقع" and "والموقع" are "موقع".
  return tokens.some((token) => token === needle || (needle.length >= 3 && token.includes(needle)));
}

function scoreOf(company: Company, objective: string): DepartmentScore[] {
  const tokens = objective.split(" ").filter(Boolean);
  return company.departments.map((department) => {
    const matched: string[] = [];
    let score = 0;
    for (const keyword of department.keywords) {
      const needle = normalizeText(keyword);
      if (!needle || matched.includes(needle)) continue;
      if (!matchesKeyword(tokens, objective, needle)) continue;
      matched.push(needle);
      // A longer phrase is a more specific signal: "عرض سعر" says more than "سعر".
      score += 1 + Math.min(3, needle.split(" ").length - 1);
    }
    return { key: department.key, score, matched };
  });
}

function confidenceOf(top: number, second: number): RouteConfidence {
  if (top >= 2 && top >= second * 2) return "high";
  if (top >= 1) return "medium";
  return "low";
}

function nameOf(company: Company, key: DepartmentKey): string {
  return company.departments.find((department) => department.key === key)?.name ?? key;
}

export function routeCompanyTask(company: Company, objective: string): RouteDecision {
  const text = typeof objective === "string" ? objective.trim() : "";
  if (!text) throw new CompanyInputError("اكتب المهمة الأول، سطر واحد يكفي.");
  if (text.length > 2000) throw new CompanyInputError("المهمة طويلة. اقسمها لمهمتين.");

  const normalized = normalizeText(text);
  const scored = scoreOf(company, normalized);
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const considered = ranked.map((entry) => ({ key: entry.key, score: entry.score }));
  const top = ranked[0];
  const second = ranked[1] ?? { key: top.key, score: 0 };

  if (!top || top.score === 0) {
    return {
      departmentKeys: [],
      triage: true,
      reason: `مفيش قسم في ${company.name} بيغطي الطلب ده بشكل واضح، فماهر هيفرزه ويحدد مين المسؤول.`,
      confidence: "low",
      considered,
    };
  }

  const collaborators = ranked
    .slice(1)
    .filter((entry) => entry.score > 0 && entry.score >= top.score * COLLABORATOR_RATIO)
    .slice(0, MAX_DEPARTMENTS_PER_TASK - 1)
    .map((entry) => entry.key);

  const departmentKeys: DepartmentKey[] = [top.key, ...collaborators];
  const owner = nameOf(company, top.key);
  const reason = collaborators.length
    ? `${owner} هي المسؤولة، ومعاها ${collaborators.map((key) => nameOf(company, key)).join(" و")} لأن الطلب فيه شغل بيخصهم.`
    : `ده شغل ${owner}، والطلب فيه كلام عن ${top.matched.slice(0, 3).join("، ")}.`;

  return {
    departmentKeys,
    triage: false,
    reason,
    confidence: confidenceOf(top.score, second.score),
    considered,
  };
}
