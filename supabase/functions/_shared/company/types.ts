/**
 * The virtual company: departments that are agents, a manager over them, and
 * reviewers that can hold work back.
 *
 * A company is not a second runtime. Its departments run through the same team
 * machinery in `_shared/agent_team` (one owner per part, one board, one budget
 * for the whole run), and each department is a member with its own persona.
 * What the company adds is the roster, the routing that decides which
 * department owns a task, and the review that decides whether the work may be
 * called finished.
 */

import type { MemberOutcomeStatus, TeamMember } from "../agent_team/types.ts";
import type { Employee } from "./hiring.ts";

/**
 * A department's key: one of the nine the roster builds, or a department he
 * typed himself (`dept_<hash>`). It is a string, not a union of nine, because
 * a company can have work that fits none of the nine and a person should not
 * have to file it under the nearest one. Everything that reads a key reads it
 * from the company's own departments, so a key that is not in the roster is
 * still a key that resolves.
 */
export type DepartmentKey = string;

/** The market the company works in. Derived from the field he types, never asked twice. */
export type CompanySector =
  | "food"
  | "retail"
  | "tech"
  | "services"
  | "education"
  | "health"
  | "real_estate"
  | "media"
  | "logistics"
  | "other";

export type Department = {
  key: DepartmentKey;
  /** The department, in his words: "التسويق". */
  name: string;
  /** The agent that runs it. A name makes the department a person he can hold to a standard. */
  agentName: string;
  /** One line: what this department owns. */
  owns: string;
  /** Voice, habits and the standard it holds itself to. Injected into every task brief. */
  persona: string;
  /** Real ids from the skills catalog, so a department can only claim a skill that exists. */
  skills: string[];
  /** Narrowed view of the company's tools. A department can never exceed the company. */
  toolScopes: string[];
  /** Routing vocabulary, Arabic and English. Matched after normalisation. */
  keywords: string[];
};

export type CompanyOfficer = { name: string; owns: string; persona: string };

export type Company = {
  id: string;
  name: string;
  field: string;
  sector: CompanySector;
  /** Who divides the work and decides when nothing fits a department. */
  manager: CompanyOfficer;
  /** Who reads the finished job before he does, and can refuse it. */
  reviewer: CompanyOfficer;
  /** Who keeps two departments off the same sentence. */
  coordinator: CompanyOfficer;
  departments: Department[];
  /**
   * The people who sit at the desks. Absent on a company made before hiring
   * existed, which is why every reader goes through `employeesOf` rather than
   * touching the field.
   */
  employees?: Employee[];
  /** What the company may spend in a day before it stops. Absent means the default. */
  dailyCap?: number;
  createdAt: string;
};

export type RouteConfidence = "high" | "medium" | "low";

export type RouteDecision = {
  /** The department that owns the task first, then any that must work with it. Empty on triage. */
  departmentKeys: DepartmentKey[];
  /** True when nothing matched: the manager decides, rather than the router guessing. */
  triage: boolean;
  /** Why, in the person's words. Shown under the task, never a score. */
  reason: string;
  confidence: RouteConfidence;
  /** Every department's score, so the page can show what was considered. */
  considered: Array<{ key: DepartmentKey; score: number }>;
};

export type StageKind = "routed" | "working" | "review" | "closed";

export type Stage = {
  kind: StageKind;
  /** The line he reads for this stage. */
  label: string;
  at: string;
  departmentKey?: DepartmentKey;
  note?: string;
  /**
   * When the desk actually started and finished, taken from the queue's own
   * claim and completion times. `at` alone is the moment the stage was written,
   * which for a queued part is the settle time and would report every run as
   * instant.
   */
  startedAt?: string | null;
  finishedAt?: string | null;
};

export type ReviewFindingCode =
  | "placeholder"
  | "missing_price"
  | "dialect"
  | "empty_part"
  | "too_long"
  | "internal_leak"
  | "contradiction";

export type ReviewFinding = { code: ReviewFindingCode; note: string };

export type ReviewVerdict = {
  verdict: "approve" | "revise";
  findings: ReviewFinding[];
  /** One line for the person, in the reviewer's voice. */
  line: string;
};

export type DepartmentWork = {
  departmentKey: DepartmentKey;
  departmentName: string;
  agentName: string;
  status: MemberOutcomeStatus;
  content: string;
  calls: number;
  error?: string;
};

/**
 * `working` is a task whose departments are queued or running outside this
 * request: the page closes, the queue keeps going, and the settle pass closes
 * the task when every part is in.
 */
export type CompanyTaskStatus = "working" | "done" | "held" | "triage" | "failed";

/**
 * One message in the order's thread. `role` says who spoke: the manager, or the
 * person whose company it is. The text is the words only - whoever renders it
 * puts the name in front, so a line never carries the same name twice.
 */
export type OrderMessage = {
  role: "manager" | "user";
  text: string;
  at: string;
  /**
   * What the manager's line is: a question he owes an answer to, or a note that
   * closes the last one. The report prints questions in the part he acts on and
   * never prints an acknowledgement as if it were still waiting on him. Absent on
   * messages written before this existed, which `isQuestionMessage` reads by their
   * opening words.
   */
  kind?: "question" | "note";
};

/**
 * The conversation on one order.
 *
 * `awaiting` is the manager having asked and nobody having answered: while it is
 * true nothing is dispatched and nothing is spent. `cleared` records that he
 * released the order in his own words. `revision` counts how many times the
 * order has gone out - a held order that resumes is version 2, not a new order,
 * so the work already done is still there when he answers late.
 */
export type OrderThread = {
  messages: OrderMessage[];
  awaiting: boolean;
  cleared: boolean;
  revision: number;
};

export type CompanyTaskResult = {
  id: string;
  companyId: string;
  objective: string;
  route: RouteDecision;
  status: CompanyTaskStatus;
  stages: Stage[];
  work: DepartmentWork[];
  /** The one text the person reads. Never one section per department. */
  answer: string;
  /** Null only when nothing was delivered to review (the manager took the task). */
  review: ReviewVerdict | null;
  /** What did not happen, in one line, or null. */
  caveat: string | null;
  /**
   * The manager's conversation about this order. Absent on an order that went
   * straight out and was never questioned.
   */
  thread?: OrderThread;
  /**
   * What he added while talking to the manager, in his words. The objective stays
   * exactly as he typed it; these are the details the desk is briefed with, so a
   * revised order does not rewrite the order he gave.
   */
  notes?: string[];
  /**
   * Why the previous version of this order came back, in the reviewer's words.
   * It goes into the department's brief so a resumed order revises the work
   * instead of starting over. Written by the company, never presented as his.
   */
  revisionContext?: string;
  budget: { total: number; spent: number; remaining: number };
};

/** The company's team for one task: the routed departments, the manager and the reviewer. */
export type CompanyTeam = {
  members: TeamMember[];
  allowedToolScopes: string[];
  budgetCalls: number;
};
