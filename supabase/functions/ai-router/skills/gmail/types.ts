// Gmail skill family: declarative definitions the runtime can load.
//
// Tiers, in the order of how much a call can change:
//   read   - looks at the signed-in user's own mailbox. Acts alone.
//   draft  - writes, so it only ever leaves a DRAFT in the user's own mailbox, shows it, and asks.
//            Nothing leaves the mailbox.
//   modify - changes labels or read state on the user's own mail. Nothing leaves the mailbox, but it
//            edits what he has, so it runs only after his yes, bound to this request.
//   send   - delivers mail to someone else. Runs only for a draft the user already saw, after his
//            explicit yes in the same conversation, bound to this request (see connector_approval.ts).
export type GmailTier = "read" | "draft" | "modify" | "send";

export interface GmailSkillSpec {
  /** The tool name the planner calls. */
  id: string;
  title: string;
  /** Written for disambiguation, so the planner picks the right one. */
  description: string;
  tier: GmailTier;
  /** The exact Composio tool slug this skill runs. */
  toolSlug: string;
  /** JSON schema of the planner input. */
  props: Record<string, unknown>;
  required: string[];
  /** Extra input checks beyond the schema. Returns a machine reason, or null when the input is fine. */
  check?: (input: Record<string, unknown>) => string | null;
  /** Turns the validated planner input into the arguments the Composio tool takes. */
  toArguments: (input: Record<string, unknown>) => Record<string, unknown>;
}

export interface GmailApproval {
  /** Immutable id of this request, as the client sent it. */
  requestId: string;
  /** What the client says the user approved. Must equal the user's operation text. */
  approvalRequestId: unknown;
  approvalOriginalText: unknown;
  /** The user's own message for this operation. */
  userOperation: string;
  /** Atomically burns the approval; true only the first time. Wired to suly_consume_connector_approval. */
  consume: () => Promise<boolean>;
}

export interface GmailContext {
  /** The signed-in user the turn belongs to. Every call is made for this user only. */
  userId: string;
  /** Runs one Composio tool for that user. */
  execute: (userId: string, toolSlug: string, args: Record<string, unknown>) => Promise<{ ok: boolean; data?: unknown; error?: string; accountId?: string }>;
  approval?: GmailApproval;
  log?: (event: Record<string, unknown>) => void;
  /** Records a failed tool call where it can be read later, one row per distinct failure. The
   *  connector path writes one; without this the skill path left no trace at all, so a failing skill
   *  was invisible unless someone read the turn's step detail. Optional: a context built without a
   *  database (a test) simply records nothing. */
  recordFailure?: (toolSlug: string, reason: string) => Promise<void>;
}

export interface GmailResult {
  ok: boolean;
  /** Plain text for the planner. */
  text: string;
  data?: unknown;
  /** Set when the skill refused to run, with a machine reason. */
  refused?: string;
  /** Set when the planner must stop and ask the user before anything else happens. */
  needsUser?: "approve_draft" | "approve_send";
  /** How many things the read actually returned, or null when the answer could not be counted.
   *  Never zero-by-default: zero is a claim about the user's mailbox, null says we could not read it. */
  observed?: number | null;
  /** The connected account the read ran against, so a row can say whose mailbox answered. */
  account?: string | null;
}
