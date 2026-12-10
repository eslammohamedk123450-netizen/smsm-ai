import { supabase } from "../../lib/supabase/client";
import { normalizeInviteCode } from "./invite-link";

export interface InviteAllowance {
  invitesLeft: number;
  grantedTotal: number;
  acceptedTotal: number;
  unseenTotal: number;
}

export interface InviteRow {
  id: string;
  code: string;
  note: string | null;
  createdAt: string;
  acceptedAt: string | null;
  joinedName: string | null;
  joinedEmail: string | null;
  joinedAt: string | null;
  seen: boolean;
}

/** Every way an acceptance can be refused, plus the one that means "we could not ask". */
export type InviteRefusal =
  | "unknown"
  | "used"
  | "expired"
  | "self"
  | "already_member"
  | "no_invites"
  | "unavailable";

export type AcceptInviteOutcome =
  | { kind: "joined" }
  | { kind: "already_joined" }
  | { kind: "refused"; reason: InviteRefusal };

const EMPTY_ALLOWANCE: InviteAllowance = { invitesLeft: 0, grantedTotal: 0, acceptedTotal: 0, unseenTotal: 0 };

function firstRow(data: unknown): Record<string, unknown> | null {
  const value = Array.isArray(data) ? data[0] : data;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The caller's own allowance. A signed-in client cannot read the tables behind this, so the only
 * numbers it ever sees are its own.
 */
export async function readInviteAllowance(): Promise<InviteAllowance> {
  const { data, error } = await supabase.rpc("suly_invite_allowance_self");
  if (error) throw new Error(error.message);
  const row = firstRow(data);
  if (!row) return EMPTY_ALLOWANCE;
  return {
    invitesLeft: count(row.invites_left),
    grantedTotal: count(row.granted_total),
    acceptedTotal: count(row.accepted_total),
    unseenTotal: count(row.unseen_total),
  };
}

/** The caller's own links, newest join first. Nothing belonging to anybody else. */
export async function listMyInvites(): Promise<InviteRow[]> {
  const { data, error } = await supabase.rpc("suly_invites_self");
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? data : [];
  return rows.map((entry) => {
    const row = entry as Record<string, unknown>;
    return {
      id: String(row.invite_id ?? ""),
      code: String(row.code ?? ""),
      note: text(row.note),
      createdAt: String(row.created_at ?? ""),
      acceptedAt: text(row.accepted_at),
      joinedName: text(row.joined_name),
      joinedEmail: text(row.joined_email),
      joinedAt: text(row.joined_at),
      seen: text(row.seen_at) !== null,
    };
  });
}

export type CreateInviteOutcome =
  | { kind: "created"; code: string }
  | { kind: "refused"; reason: "no_invites" | "all_links_open" };

/**
 * Makes one link. It costs nothing until somebody accepts it, but the balance caps how many can be
 * open at once: a link that could never be accepted is refused here rather than on the stranger's
 * screen.
 */
export async function createInvite(note?: string): Promise<CreateInviteOutcome> {
  const { data, error } = await supabase.rpc("suly_create_invite", { p_note: note?.trim() || null });
  if (error) throw new Error(error.message);
  const row = firstRow(data);
  const code = normalizeInviteCode(row?.code);
  if (code) return { kind: "created", code };
  return { kind: "refused", reason: row?.reason === "all_links_open" ? "all_links_open" : "no_invites" };
}

/** Spends one invite of the person who sent the link, and records the join for them. */
export async function acceptInvite(code: string): Promise<AcceptInviteOutcome> {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return { kind: "refused", reason: "unknown" };

  const { data, error } = await supabase.rpc("suly_accept_invite", { p_code: normalized });
  if (error) return { kind: "refused", reason: "unavailable" };

  const row = firstRow(data);
  const reason = text(row?.reason);
  if (row?.accepted === true) {
    return row?.already === true ? { kind: "already_joined" } : { kind: "joined" };
  }
  switch (reason) {
    case "unknown":
    case "used":
    case "expired":
    case "self":
    case "already_member":
    case "no_invites":
      return { kind: "refused", reason };
    default:
      return { kind: "refused", reason: "unavailable" };
  }
}

/**
 * Whether a link still opens, asked before the person spends a Google sign-in on it. The answer is
 * deliberately coarse: a code that never existed, one that was used, one revoked and one expired
 * all come back the same, so a probe learns nothing by comparing them. "throttled" means we have
 * asked too often and is about the caller, not about the code.
 */
export type PublicInviteState = "open" | "unavailable" | "throttled";

export async function checkInviteState(code: string): Promise<PublicInviteState> {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return "unavailable";

  const { data, error } = await supabase.rpc("suly_invite_state_public", { p_code: normalized });
  if (error) throw new Error(error.message);

  const state = text(firstRow(data)?.state);
  return state === "open" || state === "throttled" ? state : "unavailable";
}

/** Clears the "somebody joined" flag on the caller's own links. Answers how many were cleared. */
export async function markInvitesSeen(): Promise<number> {
  const { data, error } = await supabase.rpc("suly_mark_invites_seen");
  if (error) throw new Error(error.message);
  return count(data);
}
