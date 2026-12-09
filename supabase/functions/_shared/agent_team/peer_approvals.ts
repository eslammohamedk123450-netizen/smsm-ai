/**
 * Cross-user requests: one approval record per request.
 *
 * A request arrives from another user's agent. It is shown to its owner, he
 * approves or refuses it, and only then is anything executed and delivered.
 * A request that is never approved never reaches the other person. Work may be
 * prepared before approval; it may not be sent.
 *
 * Nothing here acts on the agent's own initiative. There is no entry point that
 * creates work for the peer, no path to delivery that skips an approval, and no
 * transition that an agent can perform for its owner.
 *
 * Vocabulary is deliberately the vault's: allow_once, allow_always, a usage
 * ceiling, and a decision the owner can read afterwards. Two lanes, one set of
 * words, so the user is not asked to learn a second approval language.
 */

export type PeerRequestState =
  | "received"
  | "shown"
  | "approved"
  | "refused"
  | "executed"
  | "delivered"
  | "expired"
  | "failed";

export type ApprovalScope = "allow_once" | "allow_always";

export type PeerRequest = {
  id: string;
  /** The user whose agent received the request and who must approve it. */
  ownerUserId: string;
  /** The user on the other side, who asked. */
  peerUserId: string;
  /** The pair relationship the request arrived under. No link, no request. */
  peerLinkId: string;
  /** What the other side asked for, in their words. */
  asked: string;
  state: PeerRequestState;
  receivedAt: string;
  shownAt: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  deliveredAt: string | null;
  expiresAt: string;
  decision: { scope: ApprovalScope; decidedBy: string; ceiling: number | null } | null;
  /** What the agent made before approval. Never sent on its own. */
  prepared: string | null;
  /** What was actually executed, after approval. */
  artifact: string | null;
  /** Set only once the owner approved delivery. */
  delivered: string | null;
};

export type PeerGrant = {
  ownerUserId: string;
  peerUserId: string;
  /** How many requests this standing approval covers. */
  ceiling: number;
  used: number;
  revoked: boolean;
  grantedAt: string;
};

export type PeerAudit = {
  requestId: string;
  ownerUserId: string;
  peerUserId: string;
  peerLinkId: string;
  asked: string;
  state: PeerRequestState;
  scope: ApprovalScope | null;
  decidedBy: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  deliveredAt: string | null;
  preparedSummary: string | null;
  artifactSummary: string | null;
};

/** Every refusal names a reason the caller can act on, not a generic failure. */
export class PeerApprovalError extends Error {
  readonly reason: string;
  constructor(reason: string, message?: string) {
    super(message ?? reason);
    this.name = "PeerApprovalError";
    this.reason = reason;
  }
}

const LEGAL: Record<PeerRequestState, PeerRequestState[]> = {
  received: ["shown", "expired", "failed"],
  shown: ["approved", "refused", "expired", "failed"],
  approved: ["executed", "failed", "expired"],
  executed: ["delivered", "failed"],
  refused: [],
  delivered: [],
  expired: [],
  failed: [],
};

const TERMINAL: PeerRequestState[] = ["refused", "delivered", "expired", "failed"];

export class PeerApprovalLedger {
  private readonly requests = new Map<string, PeerRequest>();
  private readonly grants: PeerGrant[] = [];
  private readonly now: () => number;
  private readonly ttlSeconds: number;

  constructor(input: { now?: () => number; ttlSeconds?: number } = {}) {
    this.now = input.now ?? (() => Date.now());
    this.ttlSeconds = input.ttlSeconds ?? 86_400;
  }

  /**
   * The only way a request exists: it arrives from the other side. There is no
   * "create a request for the peer" call, because that would be the agent
   * acting on its own initiative.
   */
  receive(input: {
    id: string;
    ownerUserId: string;
    peerUserId: string;
    peerLinkId: string;
    asked: string;
  }): PeerRequest {
    if (!input.peerLinkId.trim()) throw new PeerApprovalError("no_link", "a request needs an accepted link");
    if (!input.ownerUserId.trim() || !input.peerUserId.trim()) throw new PeerApprovalError("invalid_parties");
    if (input.ownerUserId === input.peerUserId) {
      throw new PeerApprovalError("same_user", "a cross-user request needs two different users");
    }
    if (!input.asked.trim()) throw new PeerApprovalError("empty_request");
    if (this.requests.has(input.id)) throw new PeerApprovalError("duplicate_request");

    const at = this.now();
    const request: PeerRequest = {
      id: input.id,
      ownerUserId: input.ownerUserId,
      peerUserId: input.peerUserId,
      peerLinkId: input.peerLinkId,
      asked: input.asked.trim(),
      state: "received",
      receivedAt: new Date(at).toISOString(),
      shownAt: null,
      decidedAt: null,
      executedAt: null,
      deliveredAt: null,
      expiresAt: new Date(at + this.ttlSeconds * 1000).toISOString(),
      decision: null,
      prepared: null,
      artifact: null,
      delivered: null,
    };
    this.requests.set(request.id, request);
    return request;
  }

  /** The owner's standing approval for one peer, with a ceiling. */
  grant(input: { ownerUserId: string; peerUserId: string; ceiling: number }): PeerGrant {
    if (!Number.isSafeInteger(input.ceiling) || input.ceiling < 1) {
      throw new PeerApprovalError("invalid_ceiling", "a standing approval needs a positive ceiling");
    }
    const grant: PeerGrant = {
      ownerUserId: input.ownerUserId,
      peerUserId: input.peerUserId,
      ceiling: input.ceiling,
      used: 0,
      revoked: false,
      grantedAt: new Date(this.now()).toISOString(),
    };
    this.grants.push(grant);
    return grant;
  }

  revoke(input: { ownerUserId: string; peerUserId: string }): void {
    for (const grant of this.grants) {
      if (grant.ownerUserId === input.ownerUserId && grant.peerUserId === input.peerUserId) {
        grant.revoked = true;
      }
    }
  }

  /**
   * Showing the request to its owner is the only way forward. A standing
   * approval does not skip this step: the owner still sees the specific
   * request before anything happens.
   */
  show(input: { id: string; byUserId: string }): PeerRequest {
    const request = this.require(input.id);
    this.assertOwner(request, input.byUserId);
    this.transition(request, "shown");
    request.shownAt = new Date(this.now()).toISOString();
    return request;
  }

  /**
   * The owner's decision, and only the owner's. An agent cannot approve for the
   * user, and the other side cannot approve on his behalf.
   */
  decide(input: {
    id: string;
    decision: "approved" | "refused";
    scope: ApprovalScope;
    byUserId: string;
  }): PeerRequest {
    const request = this.require(input.id);
    this.assertOwner(request, input.byUserId);
    if (request.state !== "shown") {
      throw new PeerApprovalError("not_shown", `a request must be shown before it is decided (state: ${request.state})`);
    }

    if (input.decision === "refused") {
      request.decision = { scope: input.scope, decidedBy: input.byUserId, ceiling: null };
      request.decidedAt = new Date(this.now()).toISOString();
      this.transition(request, "refused");
      return request;
    }

    let ceiling: number | null = null;
    if (input.scope === "allow_always") {
      const grant = this.liveGrant(request.ownerUserId, request.peerUserId);
      if (!grant) throw new PeerApprovalError("no_standing_grant", "a standing approval needs an active grant for this peer");
      if (grant.used >= grant.ceiling) {
        throw new PeerApprovalError("ceiling_reached", "this standing approval has used its requests");
      }
      grant.used += 1;
      ceiling = grant.ceiling;
    }

    request.decision = { scope: input.scope, decidedBy: input.byUserId, ceiling };
    request.decidedAt = new Date(this.now()).toISOString();
    this.transition(request, "approved");
    return request;
  }

  /**
   * Work may be prepared while the request is still waiting: doing the work is
   * not the same as sending it.
   */
  prepare(input: { id: string; artifact: string }): PeerRequest {
    const request = this.require(input.id);
    if (request.state !== "shown" && request.state !== "approved") {
      throw new PeerApprovalError("not_preparable", `cannot prepare in state ${request.state}`);
    }
    if (!input.artifact.trim()) throw new PeerApprovalError("empty_artifact");
    request.prepared = input.artifact.trim();
    return request;
  }

  /** Execution is possible only after an approval. There is no other path. */
  execute(input: { id: string; artifact: string }): PeerRequest {
    const request = this.require(input.id);
    if (request.state !== "approved") {
      throw new PeerApprovalError("not_approved", `nothing may be executed in state ${request.state}`);
    }
    if (!request.decision) throw new PeerApprovalError("not_approved", "no approval record on this request");
    if (!input.artifact.trim()) throw new PeerApprovalError("empty_artifact");
    request.artifact = input.artifact.trim();
    request.executedAt = new Date(this.now()).toISOString();
    this.transition(request, "executed");
    return request;
  }

  /**
   * Delivery is the only step the other user can observe. It requires an
   * executed, approved request, and it is the last thing that can happen.
   */
  deliver(input: { id: string; byUserId: string }): { delivered: string } {
    const request = this.require(input.id);
    this.assertOwner(request, input.byUserId);
    if (request.state !== "executed") {
      throw new PeerApprovalError("not_executed", `nothing may be delivered in state ${request.state}`);
    }
    if (!request.decision || request.decision.decidedBy !== request.ownerUserId) {
      throw new PeerApprovalError("not_approved", "delivery needs the owner's own approval");
    }
    request.delivered = request.artifact;
    request.deliveredAt = new Date(this.now()).toISOString();
    this.transition(request, "delivered");
    return { delivered: request.delivered ?? "" };
  }

  /** The line the owner can read afterwards, in his own terms. */
  audit(id: string): PeerAudit {
    const request = this.require(id);
    return {
      requestId: request.id,
      ownerUserId: request.ownerUserId,
      peerUserId: request.peerUserId,
      peerLinkId: request.peerLinkId,
      asked: request.asked,
      state: request.state,
      scope: request.decision?.scope ?? null,
      decidedBy: request.decision?.decidedBy ?? null,
      decidedAt: request.decidedAt,
      executedAt: request.executedAt,
      deliveredAt: request.deliveredAt,
      preparedSummary: summarize(request.prepared),
      artifactSummary: summarize(request.artifact),
    };
  }

  get(id: string): PeerRequest | null {
    return this.requests.get(id) ?? null;
  }

  private require(id: string): PeerRequest {
    const request = this.requests.get(id);
    if (!request) throw new PeerApprovalError("unknown_request");
    this.expireIfStale(request);
    return request;
  }

  /** An unanswered request does not wait forever, and it never becomes approved by silence. */
  private expireIfStale(request: PeerRequest): void {
    if (TERMINAL.includes(request.state)) return;
    if (Date.parse(request.expiresAt) > this.now()) return;
    request.state = "expired";
  }

  private assertOwner(request: PeerRequest, byUserId: string): void {
    if (byUserId !== request.ownerUserId) {
      throw new PeerApprovalError("not_owner", "only the owner may act on this request");
    }
  }

  private transition(request: PeerRequest, to: PeerRequestState): void {
    if (!LEGAL[request.state].includes(to)) {
      throw new PeerApprovalError("illegal_transition", `${request.state} -> ${to} is not allowed`);
    }
    request.state = to;
  }

  private liveGrant(ownerUserId: string, peerUserId: string): PeerGrant | null {
    return this.grants.find(
      (grant) => grant.ownerUserId === ownerUserId && grant.peerUserId === peerUserId && !grant.revoked,
    ) ?? null;
  }
}

function summarize(value: string | null): string | null {
  if (!value) return null;
  const line = value.trim().split("\n")[0] ?? "";
  return line.slice(0, 160);
}
