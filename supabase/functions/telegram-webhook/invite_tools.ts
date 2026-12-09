/**
 * The invite numbers, from the database that owns them.
 *
 * The invites lane exposes service-role-only functions, so the channel asks them
 * directly and never guesses a balance or mints a code of its own:
 *
 *   suly_invite_state_for(p_user_id)   invites_left, granted_total, accepted_total,
 *                                      unseen_total, untold_total
 *   suly_create_invite_for(p_user_id)  a code; creating costs nothing
 *   suly_invite_joins_for(p_user_id)   who joined, when, seen_at, told_at
 *
 * Acceptance is what spends an invite, so invites_left is how many more people
 * can still join through him, not how many links exist.
 *
 * Neither suly_mark_invites_told_for nor suly_mark_invites_seen_for is called
 * here: telling him who joined belongs to the assistant layer, and marking a
 * join told would silence a sentence that layer has not written yet.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface InviteState {
  left: number;
  granted: number;
  accepted: number;
  unseen: number;
  untold: number;
}

export interface InviteJoin {
  name: string | null;
  email: string | null;
  joinedAt: string;
  seenAt: string | null;
  toldAt: string | null;
}

export interface InviteTools {
  state(userId: string): Promise<InviteState | null>;
  create(userId: string): Promise<string | null>;
  joins(userId: string): Promise<InviteJoin[]>;
}

interface Options {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: FetchLike;
  logger?: (line: string) => void;
}

interface RpcOptions {
  base: string;
  key: string;
  fetchImpl: FetchLike;
  logger: (line: string) => void;
}

async function rpc(
  options: RpcOptions,
  name: string,
  body: Record<string, unknown>,
): Promise<unknown[] | null> {
  if (!options.base || !options.key) return null;
  try {
    const response = await options.fetchImpl(
      `${options.base}/rest/v1/rpc/${name}`,
      {
        method: "POST",
        headers: {
          apikey: options.key,
          Authorization: `Bearer ${options.key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      options.logger(`telegram: ${name} failed (${response.status})`);
      return null;
    }
    const rows = await response.json().catch(() => null);
    return Array.isArray(rows) ? rows : null;
  } catch (error) {
    options.logger(`telegram: ${name} failed: ${(error as Error).message}`);
    return null;
  }
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function createInviteTools(options: Options): InviteTools {
  const shared: RpcOptions = {
    base: options.supabaseUrl.replace(/\/+$/, ""),
    key: options.serviceRoleKey,
    fetchImpl: options.fetchImpl ??
      ((input, init) => fetch(input, init)),
    logger: options.logger ?? (() => {}),
  };

  return {
    async state(userId: string): Promise<InviteState | null> {
      const rows = await rpc(shared, "suly_invite_state_for", {
        p_user_id: userId,
      });
      if (!rows || rows.length === 0) return null;
      const row = rows[0] as Record<string, unknown>;
      return {
        left: number(row.invites_left),
        granted: number(row.granted_total),
        accepted: number(row.accepted_total),
        unseen: number(row.unseen_total),
        untold: number(row.untold_total),
      };
    },

    async create(userId: string): Promise<string | null> {
      const rows = await rpc(shared, "suly_create_invite_for", {
        p_user_id: userId,
        p_note: null,
      });
      if (!rows || rows.length === 0) return null;
      const code = (rows[0] as { code?: unknown }).code;
      return typeof code === "string" && code.length > 0 ? code : null;
    },

    async joins(userId: string): Promise<InviteJoin[]> {
      const rows = await rpc(shared, "suly_invite_joins_for", {
        p_user_id: userId,
      });
      if (!rows) return [];
      return rows.map((raw) => {
        const row = raw as Record<string, unknown>;
        return {
          name: typeof row.joined_name === "string" ? row.joined_name : null,
          email: typeof row.joined_email === "string" ? row.joined_email : null,
          joinedAt: String(row.joined_at ?? ""),
          seenAt: typeof row.seen_at === "string" ? row.seen_at : null,
          toldAt: typeof row.told_at === "string" ? row.told_at : null,
        };
      });
    },
  };
}
