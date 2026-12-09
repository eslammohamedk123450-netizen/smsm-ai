import { PeerApprovalError, PeerApprovalLedger } from "./peer_approvals.ts";

/**
 * The cross-user approval model, proven without a second user, a network or a
 * database. Every test here is one of his sentences turned into a rule.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function ledger(ttlSeconds = 3600) {
  let clock = 1_700_000_000_000;
  const instance = new PeerApprovalLedger({ now: () => clock, ttlSeconds });
  return {
    instance,
    advance(seconds: number) {
      clock += seconds * 1000;
    },
  };
}

function received(instance: PeerApprovalLedger, id = "req-1") {
  return instance.receive({
    id,
    ownerUserId: "owner-me",
    peerUserId: "friend",
    peerLinkId: "link-1",
    asked: "اعملي صورة لصفحة المنتج",
  });
}

function throwsWith(fn: () => unknown, reason: string, message: string): void {
  let thrown: unknown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof PeerApprovalError, `${message}: expected PeerApprovalError, got ${String(thrown)}`);
  assert(thrown.reason === reason, `${message}: expected ${reason}, got ${thrown.reason}`);
}

Deno.test("a request that is never approved never reaches the other person", () => {
  const { instance } = ledger();
  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });
  instance.prepare({ id: request.id, artifact: "صورة أولية" });

  throwsWith(() => instance.deliver({ id: request.id, byUserId: "owner-me" }), "not_executed", "unapproved delivery");
  assert(instance.audit(request.id).deliveredAt === null, "nothing may be delivered without approval");
  assert(instance.get(request.id)?.state === "shown", "the request stays waiting for the owner");
});

Deno.test("work can be prepared before approval; sending cannot", () => {
  const { instance } = ledger();
  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });

  instance.prepare({ id: request.id, artifact: "صورة جاهزة" });
  throwsWith(() => instance.execute({ id: request.id, artifact: "صورة جاهزة" }), "not_approved", "execute before approval");

  instance.decide({ id: request.id, decision: "approved", scope: "allow_once", byUserId: "owner-me" });
  instance.execute({ id: request.id, artifact: "صورة جاهزة" });
  const delivered = instance.deliver({ id: request.id, byUserId: "owner-me" });
  assert(delivered.delivered === "صورة جاهزة", "after approval the prepared work is what gets delivered");
});

Deno.test("a standing approval still shows the specific request and still needs a per-request yes", () => {
  const { instance } = ledger();
  instance.grant({ ownerUserId: "owner-me", peerUserId: "friend", ceiling: 3 });

  const request = received(instance);
  // Standing approval does not skip showing it, and it does not skip the yes.
  throwsWith(
    () => instance.decide({ id: request.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" }),
    "not_shown",
    "standing approval must not skip showing",
  );
  instance.show({ id: request.id, byUserId: "owner-me" });
  throwsWith(() => instance.execute({ id: request.id, artifact: "صورة" }), "not_approved", "standing approval is not a licence to act");

  instance.decide({ id: request.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" });
  instance.execute({ id: request.id, artifact: "صورة" });
  instance.deliver({ id: request.id, byUserId: "owner-me" });
  assert(instance.get(request.id)?.state === "delivered", "after an explicit yes the request completes");
});

Deno.test("a standing approval stops at its ceiling", () => {
  const { instance } = ledger();
  instance.grant({ ownerUserId: "owner-me", peerUserId: "friend", ceiling: 1 });

  const first = received(instance, "req-1");
  instance.show({ id: first.id, byUserId: "owner-me" });
  instance.decide({ id: first.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" });

  const second = received(instance, "req-2");
  instance.show({ id: second.id, byUserId: "owner-me" });
  throwsWith(
    () => instance.decide({ id: second.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" }),
    "ceiling_reached",
    "the ceiling must stop a standing approval",
  );

  // He can still say yes to this one specifically.
  instance.decide({ id: second.id, decision: "approved", scope: "allow_once", byUserId: "owner-me" });
  assert(instance.get(second.id)?.state === "approved", "a per-request yes still works past the ceiling");
});

Deno.test("a revoked standing approval grants nothing", () => {
  const { instance } = ledger();
  instance.grant({ ownerUserId: "owner-me", peerUserId: "friend", ceiling: 5 });
  instance.revoke({ ownerUserId: "owner-me", peerUserId: "friend" });

  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });
  throwsWith(
    () => instance.decide({ id: request.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" }),
    "no_standing_grant",
    "revoked approval must not authorise anything",
  );
});

Deno.test("refusal is terminal and nothing goes back", () => {
  const { instance } = ledger();
  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });
  instance.decide({ id: request.id, decision: "refused", scope: "allow_once", byUserId: "owner-me" });

  throwsWith(() => instance.execute({ id: request.id, artifact: "صورة" }), "not_approved", "refused execution");
  throwsWith(() => instance.deliver({ id: request.id, byUserId: "owner-me" }), "not_executed", "refused delivery");
  assert(instance.audit(request.id).state === "refused", "the refusal is recorded");
});

Deno.test("only the owner decides, and a request always has two different users", () => {
  const { instance } = ledger();
  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });

  throwsWith(
    () => instance.decide({ id: request.id, decision: "approved", scope: "allow_once", byUserId: "friend" }),
    "not_owner",
    "the other side cannot approve",
  );
  throwsWith(
    () => instance.show({ id: request.id, byUserId: "owner-me-agent" }),
    "not_owner",
    "an agent cannot act for its owner",
  );
  throwsWith(
    () => instance.receive({ id: "x", ownerUserId: "owner-me", peerUserId: "owner-me", peerLinkId: "link-1", asked: "؟" }),
    "same_user",
    "a cross-user request needs two users",
  );
  throwsWith(
    () => instance.receive({ id: "y", ownerUserId: "owner-me", peerUserId: "friend", peerLinkId: "", asked: "؟" }),
    "no_link",
    "no link, no request",
  );
});

Deno.test("an unanswered request expires instead of waiting forever", () => {
  const clock = ledger(60);
  const request = received(clock.instance);
  clock.instance.show({ id: request.id, byUserId: "owner-me" });

  clock.advance(61);
  throwsWith(() => clock.instance.execute({ id: request.id, artifact: "صورة" }), "not_approved", "expired request");
  assert(clock.instance.audit(request.id).state === "expired", "silence is not approval");
});

Deno.test("the audit line says who asked, what was asked, what was done and who approved", () => {
  const { instance } = ledger();
  instance.grant({ ownerUserId: "owner-me", peerUserId: "friend", ceiling: 2 });
  const request = received(instance);
  instance.show({ id: request.id, byUserId: "owner-me" });
  instance.decide({ id: request.id, decision: "approved", scope: "allow_always", byUserId: "owner-me" });
  instance.execute({ id: request.id, artifact: "صورة 1080x1080\nبخلفية داكنة" });
  instance.deliver({ id: request.id, byUserId: "owner-me" });

  const audit = instance.audit(request.id);
  assert(audit.peerUserId === "friend", "the audit must name who asked");
  assert(audit.asked.includes("صورة"), "the audit must keep what was asked");
  assert(audit.scope === "allow_always", "the audit must record which approval was used");
  assert(audit.decidedBy === "owner-me", "the audit must record who approved");
  assert(audit.artifactSummary === "صورة 1080x1080", "the audit summarises what was actually sent");
  assert(audit.deliveredAt !== null, "the audit must record delivery");
});

Deno.test("an agent has no way to make work for the peer on its own", () => {
  const { instance } = ledger();
  // The only constructor of work is an inbound request; there is no outbound
  // entry point on the ledger at all.
  const surface = Object.getOwnPropertyNames(PeerApprovalLedger.prototype)
    .filter((name) => name !== "constructor");
  const outbound = surface.filter((name) => /send|initiate|propose|create/i.test(name));
  assert(outbound.length === 0, `the ledger must not expose an outbound path, found ${outbound.join(", ")}`);
  assert(surface.includes("receive"), "inbound is the only way a request exists");
  assert(instance.get("nothing") === null, "nothing exists without a request");
});
