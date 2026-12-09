// supabase/functions/ai-router/agent/boundary.ts
//
// Where the agent acts on its own and where it stops. This is the decision the owner stressed most,
// so it lives in code that a test can hold, not in a sentence a prompt can drift away from:
//
//   act                his own data, read only, or a write that reaches nobody and can be undone
//                      from here. The agent just does it.
//   prepare_then_ask   anything that reaches another person, or writes into his account. The agent
//                      prepares the exact artifact - the message, the event, the file - and stops.
//                      The step runs only on a permission that names that exact artifact.
//   hand_back          spending, credentials, account settings, sharing standing access, or
//                      anything with no execution path at all. The agent never runs it.
//
// The cross-user rule, in his words: cross-user work is prepared first and only sent after an
// explicit permission that shows the specific request. That is two facts in this file:
//   1. a step that reaches another person can never be `act`, whatever a family declares;
//   2. a send is only reachable when the artifact already exists from an earlier turn AND the
//      permission names that exact artifact. A yes to something else is not a yes to this.
//
// Fail closed: an unknown audience is treated as another person, a missing declaration is treated
// as needing permission, and a missing path is a hand-back.

export type Audience = "self" | "other" | "unknown";

export type Boundary = "act" | "prepare_then_ask" | "hand_back";

/** What the loop knows about a step before it runs it. */
export interface ActionShape {
  /** Who the effect lands on. `unknown` is read as `other`. */
  audience: Audience;
  /** Destroys or overwrites something that cannot be restored from here. */
  destructive?: boolean;
  /** Spends money or credits, or changes credentials or account settings. */
  accountLevel?: boolean;
  /** A live skill exists that can do it. Without one, there is nothing to run. */
  hasPath: boolean;
  /** The family's own declaration, when it made one. */
  declared?: "act" | "ask" | "hand_back";
}

/**
 * The boundary for one step. Most restrictive first: an account-level action is his whatever else
 * is true of it, and a step that reaches another person is never `act`.
 */
export function boundaryFor(action: ActionShape): Boundary {
  if (action.accountLevel) return "hand_back";
  if (!action.hasPath) return "hand_back";
  if (action.declared === "hand_back") return "hand_back";
  if (action.audience === "other" || action.audience === "unknown") return "prepare_then_ask";
  if (action.declared === "ask" || action.destructive) return "prepare_then_ask";
  return "act";
}

/** Why the boundary came out the way it did, in words the report can carry. */
export function boundaryReason(action: ActionShape, boundary: Boundary): string {
  if (action.accountLevel) return "بيصرف أو بيغيّر إعدادات أو بيانات دخول، وده مش من حقي.";
  if (!action.hasPath) return "مفيش أداة متاحة تنفّذ الخطوة دي دلوقتي.";
  if (action.declared === "hand_back") return "العيلة اللي بتملك المهارة سلّمتها لك.";
  if (action.audience === "other" || action.audience === "unknown") {
    return "الخطوة دي بتوصل لحد تاني، فبتتجهّز الأول وتتبعت بموافقة صريحة عليها.";
  }
  if (boundary === "prepare_then_ask") return "الخطوة دي بتكتب في حسابك، فبتوقف على موافقتك.";
  return "قراءة في بياناتك، مفيش حاجة بتتغيّر.";
}

/** A step that reaches another person, as the loop sees it. */
export interface CrossUserStep {
  /** `prepare` builds the artifact and reaches nobody; `send` is what leaves the app. */
  mode: "prepare" | "send";
  /** True when the artifact already exists from an earlier turn, with its own id. */
  artifactReady: boolean;
  /** True when the permission the caller supplied names that exact artifact. */
  permissionNamesArtifact: boolean;
}

export type CrossUserVerdict =
  | { outcome: "prepare"; reason: string }
  | { outcome: "send"; reason: string }
  | { outcome: "refused"; reason: string };

/**
 * The cross-user rule for one step. Preparing is always allowed - it reaches nobody. Sending needs
 * both halves: the artifact exists, and the permission names it. A send in the same turn that
 * prepared it is refused, so a yes can only ever follow something he has actually seen.
 */
export function crossUserVerdict(step: CrossUserStep): CrossUserVerdict {
  if (step.mode === "prepare") {
    return { outcome: "prepare", reason: "بتتجهّز ومش بتوصل لحد؛ هوقف قبل الإرسال." };
  }
  if (!step.artifactReady) {
    return {
      outcome: "refused",
      reason: "مفيش حاجة متجهّزة أبعتها. لازم أجهّز الرسالة أو الملف الأول وتعتمده قبل أي إرسال.",
    };
  }
  if (!step.permissionNamesArtifact) {
    return {
      outcome: "refused",
      reason: "الموافقة اللي وصلتني مش على الحاجة دي بعينها، فمش هبعت. محتاج موافقة صريحة على نفس الطلب.",
    };
  }
  return { outcome: "send", reason: "الحاجة متجهّزة والموافقة عليها بعينها، فأقدر أبعت." };
}
