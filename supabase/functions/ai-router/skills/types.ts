// Skill layer for the ai-router agent.
//
// A skill is one capability the agent can call: a name, a JSON-schema input, and a runner.
// The runner kinds mirror the four ways a Studio skill actually worked:
//   model   - the text is an instruction the planner follows; the answer is written in the turn.
//   docgen  - pure code builds a real file (Word, Excel, PowerPoint, PDF) and returns a link.
//   llm     - a short server-side completion, then the answer or a file.
//   job     - a long render handed to a queue; the caller polls, the request never stays open.
//
// Source of the port: eslammohamedk123450-netizen/Suly_Studio, read-only (see PROVENANCE.md).

export type SkillRunner = "model" | "docgen" | "llm" | "job";

/** `write` would require an approval step before running. Skills only ever produce content for
 *  the person who asked, so they are `read`: nothing external is changed and nothing is spent. */
export type SkillEffect = "read" | "write";

/** What a skill is allowed to do, as the permission gate reads it. `act` does the work the request
 *  asked for inside the turn, which for a content skill means writing text for the person who asked
 *  and reaching no account; `approve` and `hand_back` are the other two routes a skill can take. */
export type SkillTier = "act" | "approve" | "hand_back";

export type SkillStatus =
  /** Written for this platform, and runs today with no extra credential. */
  | "native"
  /** Runs today with no extra credential. */
  | "ported"
  /** Code is complete; needs one named key or account before it can run. */
  | "ported_needs_key"
  /** Code is present but a Studio-only dependency (its own tables, bucket or metering) must be
   *  mapped to this platform before the skill can run. */
  | "needs_adaptation";

export interface SkillFile {
  name: string;
  url: string;
  mime?: string;
  bytes?: number;
}

export interface SkillResult {
  ok: boolean;
  text: string;
  files?: SkillFile[];
  data?: unknown;
  refused?: string;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface SkillLlmOptions {
  messages: LlmMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Ask for a JSON object and parse it. */
  json?: boolean;
  timeoutMs?: number;
}

export interface SkillContext {
  /** Service-role client for this platform's project. */
  supabase: any;
  /** The signed-in user the turn belongs to. */
  userId: string;
  /** Server-side completion on this platform's own model pool. */
  llm?: (options: SkillLlmOptions) => Promise<string>;
  /** Store a produced file privately and return a short-lived link. */
  upload?: (input: { bytes: Uint8Array; filename: string; mime: string }) => Promise<{ url: string; path: string }>;
  log?: (event: Record<string, unknown>) => void;
  now?: () => Date;
}

export interface SkillSpec {
  /** The tool name the planner calls. Namespaced by family, e.g. document.word. */
  id: string;
  /** Arabic label for logs and the catalog. */
  title: string;
  family: string;
  /** What the planner reads to choose this skill. Written for disambiguation. */
  description: string;
  runner: SkillRunner;
  effect: SkillEffect;
  /** The route the skill takes through the permission gate. `act` does the work in this turn. */
  tier?: SkillTier;
  /** A connector or tool path the skill would call, e.g. `composio.gmail.send_email`. A skill in
   *  the content family must leave this empty: producing text for the person who asked reaches no
   *  account. */
  toolPath?: string;
  props: Record<string, unknown>;
  required: string[];
  /** The Studio action_prices key this skill carried, kept for parity. */
  priceKey?: string;
  /** model runner only: the instruction the turn follows. */
  instruction?: string;
  /** model runner only: length past which the skill refuses in words instead of cutting text. */
  maxInput?: number;
  run?: (input: Record<string, unknown>, ctx: SkillContext) => Promise<SkillResult>;
  /** Where in the Studio repo this came from. */
  source: string;
  status: SkillStatus;
  /** Keys, accounts or tables the skill needs at runtime. */
  needs?: string[];
  notes?: string;
}

export const str = (description: string) => ({ type: "string", description });
export const int = (description: string) => ({ type: "integer", description });
export const arr = (description: string, items: Record<string, unknown> = { type: "string" }) => ({
  type: "array",
  description,
  items,
});

export function fail(text: string, refused?: string): SkillResult {
  return { ok: false, text, refused };
}
