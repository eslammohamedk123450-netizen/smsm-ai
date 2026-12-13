// Contributions: a person pastes a link to a GitHub repo, a folder, or one skill file, and the
// playbook inside it becomes a skill in this product.
//
// Two rules decide what happens to it, and both are enforced before anything reaches a turn:
//
//   1. It composes the tools this product already has. A step that needs a tool we do not have is
//      refused by name, and nothing is stored as a skill.
//   2. It is retrievable only after its own proof ran and passed. The proof has two halves: the
//      playbook must be found for its own trigger request while it is active, and it must NOT be
//      found while it is still pending. The second half is the one that matters. A check that
//      passes with the skill withheld proves nothing, so a red run that passes refuses the skill.

export type SourceKind = "repo" | "folder" | "file";

export interface SourceLink {
  kind: SourceKind;
  host: string;
  owner: string;
  repo: string;
  /** Branch, tag or commit as written in the link. null means the repository's default branch. */
  ref: string | null;
  /** Path inside the repository. "" for a repository root. */
  path: string;
  url: string;
}

export interface FetchedSource {
  kind: SourceKind;
  url: string;
  owner: string;
  repo: string;
  ref: string;
  path: string;
  sha: string;
  bytes: number;
  text: string;
  contentHash: string;
}

export interface SkillDraft {
  name: string;
  /** What it does, from the file's own words, tightened to one paragraph. */
  description: string;
  /** When it fires: the line a request is matched against. */
  whenToUse: string;
  /** A real request the proof runs against. */
  triggerExample: string;
  steps: string[];
  /** Registered tool ids this playbook composes. Never a new one. */
  tools: string[];
  source: FetchedSource;
  warnings: string[];
}

export interface SkillCandidate {
  /** The folder the file sits in: the name a person recognises. */
  name: string;
  path: string;
  url: string;
}

export interface Refusal {
  code: string;
  /** What the person reads: one sentence, naming the tool or the service when there is one. */
  message: string;
  detail?: string;
  tool?: string;
  service?: string;
  /** When the link was a repo or a folder and the skill files are inside it, the ones to pick from.
   *  A repo root is the most likely thing a person pastes first, so it answers with the files
   *  instead of "no steps in this one". */
  candidates?: SkillCandidate[];
}

export type DraftResult =
  | { ok: true; draft: SkillDraft }
  | { ok: false; refusal: Refusal };

export interface ProofRun {
  /** Did retrieval find the skill for its trigger request? */
  found: boolean;
  /** Did the assertion "this skill must be retrievable" hold in this run? */
  ok: boolean;
  detail: string;
}

export interface Proof {
  request: string;
  green: ProofRun;
  red: ProofRun;
  tools: string[];
  passed: boolean;
  code: string;
  detail: string;
  at: string;
}

export type ContributionState = "drafted" | "proven" | "failed";

export interface ContributionRow {
  id: string;
  user_id: string;
  name: string;
  description: string;
  when_to_use: string;
  trigger_example: string;
  steps: string[];
  tools: string[];
  source_kind: SourceKind;
  source_url: string;
  source_ref: string;
  source_path: string;
  source_sha: string;
  content_hash: string;
  bytes: number;
  state: ContributionState;
  refusal_code: string | null;
  refusal_detail: string | null;
  proof: Proof | null;
  learned_skill_id: string | null;
  visibility: "private" | "community";
  created_at: string;
  updated_at: string;
}
