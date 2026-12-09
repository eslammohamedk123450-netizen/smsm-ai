/**
 * Multi-agent teams: the shapes the coordinator and the members share.
 *
 * A team does not add a second execution runtime. Each member still runs the
 * central Agent loop with the same tool registry and the same credit ledger.
 * What is new is the part that keeps several agents from stepping on each
 * other: one owner per unit of work, one board that records who did what, and
 * one budget for the whole run.
 */

export type TeamMemberRole = "coordinator" | "specialist" | "reviewer";

export type TeamMember = {
  id: string;
  name: string;
  role: TeamMemberRole;
  /**
   * The one job this member owns. Job keys are unique inside a team, so a
   * duplicated job is a planning error rather than a runtime race.
   */
  jobKey: string;
  /** What the member is asked to do, in the user's language. */
  job: string;
  /** How that part is named to the person, in Arabic. Never an internal job key. */
  jobLabel?: string;
  /** Who this member is: voice, habits, what it cares about. Injected into its brief. */
  personality?: string;
  /** Narrowed view of the team's tools. A member can never exceed the team. */
  toolScopes: string[];
  skills: string[];
  /** Hard cap on model calls this member may start in one run. */
  maxCalls: number;
  /** Set when this member writes a shared artifact, so a second writer is caught. */
  artifactKey?: string;
};

export type Team = {
  id: string;
  userId: string;
  name: string;
  members: TeamMember[];
  /** What the user's account grants this team. A member's scopes must be a subset. */
  allowedToolScopes: string[];
  /** Team-wide ceiling in model calls. Minted as one credit hold per run. */
  budgetCalls: number;
};

export type TeamRunStatus = "running" | "completed" | "partial" | "failed" | "cancelled";

export type BoardKind =
  | "run"
  | "claim"
  | "result"
  | "note"
  | "handoff"
  | "conflict"
  | "failed"
  | "released";

export type BoardRow = {
  seq: number;
  runId: string;
  userId: string;
  kind: BoardKind;
  slotKey: string | null;
  memberId: string | null;
  summary: string;
  payload: Record<string, unknown>;
  at: string;
};

export type NewBoardRow = {
  runId: string;
  userId: string;
  kind: BoardKind;
  slotKey?: string | null;
  memberId?: string | null;
  summary: string;
  payload?: Record<string, unknown>;
};

export type ClaimOutcome =
  | { claimed: true; claimId: string; attempt: number }
  | { claimed: false; reason: "taken" | "member_busy" | "out_of_scope" | "run_closed" | "unknown_run" };

export type Slot = {
  slotKey: string;
  memberId: string;
  job: string;
  /** Deterministic brief built from the team's task; the member never sees the chat transcript. */
  brief: string;
};

export type MemberOutcomeStatus = "completed" | "partial" | "failed" | "skipped";

export type MemberOutcome = {
  memberId: string;
  memberName: string;
  slotKey: string;
  /** The part's name in the person's words, so the footer never shows a job key. */
  jobLabel?: string;
  status: MemberOutcomeStatus;
  /** What the member produced, already bounded by the member runner. */
  content: string;
  calls: number;
  /** Set when the member wrote a shared artifact, so a second writer can be detected. */
  artifactKey?: string;
  artifactHash?: string;
  error?: string;
};

export type Conflict = {
  artifactKey: string;
  members: string[];
  slotKeys: string[];
};

export type JoinedResult = {
  /** One-line title of the deliverable, taken from the task. */
  title: string;
  /** The joined deliverable itself: one body, not one section per member. */
  body: string;
  /** The only text that reaches the user. */
  answer: string;
  /** One line per member, for the run card. */
  attribution: Array<{ memberId: string; memberName: string; slotKey: string; status: MemberOutcomeStatus; note: string }>;
  /** Plain-language note about work that did not finish, or null. */
  caveat: string | null;
  /** The reviewer's line, when the team has a reviewer. */
  reviewLine?: string;
};

export type ReviewVerdict = "approve" | "revise";

export type ReviewFinding = { code: string; note: string };

export type ReviewResult = {
  verdict: ReviewVerdict;
  findings: ReviewFinding[];
  reviewedBody: string;
};

export type TeamRunResult = {
  runId: string;
  status: TeamRunStatus;
  /** Every review round, in order, so the person can see the work was checked. */
  reviews: ReviewResult[];
  rounds: number;
  outcomes: MemberOutcome[];
  conflicts: Conflict[];
  budget: { total: number; spent: number; remaining: number };
  joined: JoinedResult;
  rows: BoardRow[];
};
