// Skill layer for the ai-router agent.
//
// A skill is one capability the agent can call: a name, a JSON-schema input, and a runner.
// The runner kinds mirror the four ways a Studio skill actually worked:
//   model   - the text is an instruction the planner follows; the answer is written in the turn.
//   docgen  - pure code builds a real file (Word, Excel, PowerPoint, PDF) and returns a link.
//   llm     - a short server-side completion, then the answer or a file.
//   code    - pure code returns what it read or computed, with no completion anywhere in it. The
//             distinction is the point: reading.full_page is a page read with no model in it, and a
//             label saying "llm" would promise a call that does not happen.
//   job     - a long render handed to a queue; the caller polls, the request never stays open.
//
// Source of the port: eslammohamedk123450-netizen/Suly_Studio, read-only (see PROVENANCE.md).

import type { CompanyAssistantDeps } from "../../_shared/company/assistant.ts";
import { stripRetryAdvice } from "../../_shared/retry_advice.ts";

export type SkillRunner = "model" | "docgen" | "llm" | "code" | "job";

/** `read` changes nothing outside this app and runs alone. `write` changes something in a system
 *  the person owns (their calendar, their files, their repository): the agent loop stops at the
 *  preview and the skill only runs after that person approves the exact operation. */
export type SkillEffect = "read" | "write";

/**
 * How far a skill may go on its own, stated rather than inferred from prose:
 *   act        reads; runs alone.
 *   approve    writes into a system the person owns; the loop stops at a preview first.
 *   hand_back  runs nothing at all: it returns the exact steps so the person does it himself.
 * A skill that reaches an outside system must declare one of these.
 */
export type SkillTier = "act" | "approve" | "hand_back";

export type SkillStatus =
  /** Written for this platform and runnable here today, with no Studio original behind it.
   *  The content family is the first of these: it produces text for the person who asked. */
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
  /** How many things a read actually returned, or null when the answer could not be counted.
   *  Never zero-by-default: a zero is a claim about the user's data, null says we could not read it. */
  observed?: number | null;
  /** The connected account a read ran against, so the row can say whose mailbox or drive answered. */
  account?: string | null;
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
  /** The user's go-ahead for this one request, when the client sent a valid envelope. Only a skill
   *  that sends or changes something consumes it, once. */
  approval?: SkillApproval;
  /** The person's own message for this turn, when the caller has it. A skill that has to record
   *  what an approval was for stores this, so the row carries his words rather than a summary. */
  userText?: string;
  /** The inbound message this turn answers, when the caller has it. A write that must happen once
   *  per request - a reminder is the case - keys its row on this, so a tool called twice in a turn,
   *  or a turn the client retried, still makes one row. Never produced by the model. */
  requestKey?: string;
  /** The caller's own access token, when the skill has to talk to an endpoint that authenticates the
   *  person rather than the platform - `functions/v1/contributions` stamps its row with whoever the
   *  token belongs to. Absent means the skill must refuse, never write as somebody else. */
  userJwt?: string;
  /** A per-user Google access token, resolved by the caller when this person has connected the
   *  account. The skill falls back to the function's own secret, and refuses when it has neither. */
  googleAccessToken?: Partial<Record<"calendar" | "drive", string>>;
  /** The fetch a Google skill calls. Left out in production; a test passes its own so the exact
   *  URL and body a skill sends can be asserted without touching a real account. */
  httpFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** The company's own stores. Left out in production, where the company skills build them from
   *  `supabase`; a test passes its own so the exact request a skill sends to the company handler can
   *  be asserted without a real company in a real database. */
  company?: CompanyAssistantDeps;
}

export interface SkillApproval {
  requestId: string;
  approvalRequestId: unknown;
  approvalOriginalText: unknown;
  userOperation: string;
  /** Burns the approval atomically (suly_consume_connector_approval); true only the first time. */
  consume: () => Promise<boolean>;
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
  /** Declared for every skill that reaches an outside system or hands work back to the person. */
  tier?: SkillTier;
  /** True for every `approve` (write) skill, and only those: the loop refuses to run it without
   *  approval. */
  requiresApproval?: boolean;
  /** The exact request this skill sends, e.g. `composio:GITHUB_LIST_REPOSITORY_ISSUES` or
   *  `GET https://www.googleapis.com/calendar/v3/...`. Declared so a reviewer can trace a skill to
   *  its one call instead of trusting a description. */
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
  // A failure is said once, with its cause, and stops. Retry advice at the end («جرّب تاني بعد
  // شوية») promises that trying again will work, and on 16 Dec the benchmark read it twice on the
  // same failure where nothing had changed. The door strips it, so no family can serve it again,
  // and a sentence that carries it is a sentence to rewrite rather than to rely on this.
  return { ok: false, text: stripRetryAdvice(text), refused };
}
