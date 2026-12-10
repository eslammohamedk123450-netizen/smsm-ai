// supabase/functions/_shared/placement.ts
//
// Automatic placement of a provider key's models.
//
// The owner's rule, at 02:11: "look first at the free models it has, look at their
// strength, and put them in the right place, and decide when it consumes, when it is
// used, when it is called." And: the model that answers him must be the best one free
// at that moment, not the cheapest that works.
//
// So placement is decided from measurement, never from a vendor tier or a name:
//   * only a model that answered the whole probe is placed at all;
//   * the fast ones take the routine lanes, which is where the volume is;
//   * the slow ones stay out of the lane a person reads, so his answer never waits
//     behind an eleven-second model when a two-second one is free;
//   * a model's priority comes from its measured latency, so the router tries the
//     quickest good model first inside each lane.
//
// Manual mode stands aside completely: no row is written, nothing is enabled, and the
// run reports what it would have done so the person can place the key himself.

export type RouteRole = "chat" | "planner" | "worker" | "reviewer" | "summarizer";
export type PlacementMode = "auto" | "manual";

export interface ModelMeasurement {
  identifier: string;
  /** HTTP status of the probe. Only 200 counts as answered. */
  status: number;
  /** Round trip in milliseconds. */
  latencyMs: number;
  /** 0-4: parsed, the capital, 17*23, a string reversal, the exact word. */
  score: number;
  contextWindow?: number | null;
  /** Set when the provider says the model is free. Used for the probe cap, not for placement. */
  free?: boolean;
  /**
   * Set for a lane that spends the owner's money: the Suly Nova gateway, billed to his
   * own account. Such a model is never placed by the automatic run, whatever it scores.
   * It answers only when it is asked for by name.
   */
  billable?: boolean;
}

export interface Placement {
  identifier: string;
  roles: RouteRole[];
  priority: number;
  capabilities: Record<string, boolean>;
  reason: string;
  /** The measured numbers behind the decision, so a sentence can be built from fields. */
  latencyMs: number;
  score: number;
}

/** A model that was holding a lane before this run placed something in it. */
export interface DisplacedModel {
  role: RouteRole;
  identifier: string;
}

export interface SkippedModel {
  identifier: string;
  reason: string;
}

export interface PlacementPlan {
  mode: PlacementMode;
  placements: Placement[];
  skipped: SkippedModel[];
  /** True when the plan is a description of what would happen, not a decision. */
  proposedOnly: boolean;
}

/** Lanes a person reads, in the order they are filled. */
const READ_LANES: RouteRole[] = ["chat", "planner"];
const BULK_LANES: RouteRole[] = ["worker", "summarizer"];

/** Latency bands. A person notices anything above three seconds in a chat answer. */
const FAST_MS = 1000;
const USABLE_MS = 3000;

export function planPlacement(measurements: readonly ModelMeasurement[], mode: PlacementMode): PlacementPlan {
  const placements: Placement[] = [];
  const skipped: SkippedModel[] = [];

  for (const measurement of measurements) {
    if (measurement.billable === true) {
      skipped.push({
        identifier: measurement.identifier,
        reason: "paid lane on his own account, so it is never placed automatically and never enters the rotation; it answers only when it is asked for by name",
      });
      continue;
    }
    if (measurement.status !== 200) {
      skipped.push({ identifier: measurement.identifier, reason: `probe answered ${measurement.status}, not 200` });
      continue;
    }
    if (measurement.score < 4) {
      skipped.push({ identifier: measurement.identifier, reason: `scored ${measurement.score}/4 on the probe` });
      continue;
    }
    const fast = measurement.latencyMs <= FAST_MS;
    const usable = measurement.latencyMs <= USABLE_MS;
    // Fast and good carries both the routine and the lane a person reads. Slow but
    // good still works, it just never sits where someone is waiting on it.
    const roles: RouteRole[] = fast ? [...READ_LANES, ...BULK_LANES] : usable ? ["chat", "worker"] : ["worker"];
    const priority = fast ? 50 : usable ? 60 : 70;
    placements.push({
      identifier: measurement.identifier,
      roles,
      priority,
      // Only chat is asserted: the probe proves the model answers, nothing else.
      capabilities: { chat: true },
      latencyMs: measurement.latencyMs,
      score: measurement.score,
      reason: `${measurement.score}/4 in ${measurement.latencyMs}ms, so ${fast ? "fast enough for the lane a person reads" : usable ? "usable, kept out of the planner lane" : "slow, bulk work only"}`,
    });
  }

  placements.sort((a, b) => a.priority - b.priority || a.identifier.localeCompare(b.identifier));
  return { mode, placements, skipped, proposedOnly: mode === "manual" };
}

/**
 * The confirmation a person reads after a key is placed. Plain sentences, the counts
 * first, then what went where, then what was left out and why. Nothing here is a
 * claim about a model that was not measured.
 */
export function describePlacement(
  providerName: string,
  keyLabel: string,
  plan: PlacementPlan,
  measured: number,
  displaced: readonly DisplacedModel[] = [],
): string {
  if (plan.mode === "manual") {
    return [
      `Manual placement is on, so nothing was placed for the key ${keyLabel} on ${providerName}.`,
      `I measured ${measured} model${measured === 1 ? "" : "s"}: ${plan.placements.length} passed and are waiting for you to place them, ${plan.skipped.length} did not pass.`,
      plan.placements.length ? `Waiting: ${plan.placements.map((p) => p.identifier).join(", ")}.` : "Nothing passed the probe.",
    ].join(" ");
  }
  if (plan.placements.length === 0) {
    return `Key ${keyLabel} on ${providerName} was measured and placed nowhere: none of the ${measured} model${measured === 1 ? "" : "s"} passed the probe. Nothing will route to it.`;
  }
  const read = plan.placements.filter((p) => p.roles.includes("chat"));
  const bulk = plan.placements.filter((p) => !p.roles.includes("chat"));
  const parts = [`Key ${keyLabel} on ${providerName} is live. I measured ${measured} model${measured === 1 ? "" : "s"} and placed ${plan.placements.length}.`];
  if (read.length) parts.push(`Answers him: ${read.map((p) => p.identifier).join(", ")}.`);
  if (bulk.length) parts.push(`Bulk work: ${bulk.map((p) => p.identifier).join(", ")}.`);
  if (plan.skipped.length) parts.push(`Left out: ${plan.skipped.map((s) => `${s.identifier} (${s.reason})`).join("; ")}.`);
  // Same sentence, one clause: what it displaced, so a person reading once knows
  // whether a working thing got better or got swapped.
  if (displaced.length) {
    parts.push(`Took ${displaced.map((d) => `${d.role} from ${d.identifier}`).join(", ")}.`);
  }
  return parts.join(" ");
}

/**
 * Placement by instruction, not by measurement.
 *
 * The owner said at 02:23 that a key for our own gateway is coming and it carries one
 * model, Nova, and only Nova. That is not a job for the probe: the probe would find the
 * siblings and place them too. So an instructed placement names exactly one identifier
 * and nothing else is measured, added, or enabled from that provider.
 */
export function planInstructedPlacement(
  identifier: string,
  roles: RouteRole[] = ["chat", "planner", "worker"],
  priority = 40,
): PlacementPlan {
  const clean = identifier.trim();
  if (clean.length === 0) {
    return { mode: "auto", placements: [], skipped: [], proposedOnly: false };
  }
  return {
    mode: "auto",
    placements: [{
      identifier: clean,
      roles: [...roles],
      priority,
      capabilities: { chat: true },
      latencyMs: 0,
      score: 0,
      reason: "placed by his instruction, not by the probe",
    }],
    skipped: [],
    proposedOnly: false,
  };
}
