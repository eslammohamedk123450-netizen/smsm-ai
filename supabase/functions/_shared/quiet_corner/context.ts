// What the router needs to know about the corner, in one line.
//
// The corner only becomes a corner if it follows him out of the page: a game played at 1am is
// something she brings up the next morning without being asked. So the router reads the last games
// of the account it is answering and puts ONE sentence in front of the model, with an instruction
// not to repeat it. Nothing here writes; the page and the bot's own skill record the results.

import { cornerContextLine, type CornerGame, type GameId, type Result } from "./corner.ts";

export interface CornerRow {
  game: string;
  result: string;
  points_you: number;
  points_her: number;
  seconds: number | null;
  played_at: string;
}

export function rowsToGames(rows: CornerRow[] | null | undefined): CornerGame[] {
  if (!Array.isArray(rows)) return [];
  const out: CornerGame[] = [];
  for (const row of rows) {
    if (!row || typeof row.played_at !== "string") continue;
    const game = row.game as GameId;
    const result = row.result as Result;
    if (game !== "tawla" && game !== "four" && game !== "xo") continue;
    if (result !== "you" && result !== "her" && result !== "draw") continue;
    out.push({
      game,
      result,
      pointsYou: Number(row.points_you ?? 0),
      pointsHer: Number(row.points_her ?? 0),
      playedAt: row.played_at,
      seconds: Number(row.seconds ?? 0),
    });
  }
  return out;
}

/**
 * The block for the prompt, or null when the account has never played.
 *
 * A read that fails is not a "no games": it returns null and the turn goes on without the corner,
 * because a database hiccup must not turn into her forgetting him out loud.
 */
export interface CornerRpcClient {
  /** Supabase's rpc returns a thenable builder, not a plain promise, so the shape is PromiseLike. */
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * How long "he has never played" is remembered before the database is asked again.
 *
 * Ten minutes, not forever: a game he plays now must show up in the next few turns, and a user who
 * has never played must not cost a round trip on every single turn. Measured on 15 Dec: this block
 * was 0 characters and one round trip on each of five turns.
 */
const EMPTY_TTL_MS = 10 * 60_000;
const emptyUntil = new Map<string, number>();

/** Test seam: forget every remembered empty corner. */
export function clearCornerCache(): void {
  emptyUntil.clear();
}

export async function readCornerContext(
  supabase: CornerRpcClient,
  userId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const remembered = emptyUntil.get(userId);
  if (remembered && now.getTime() < remembered) return null;
  try {
    const { data, error } = await supabase.rpc("suly_corner_games_for", { p_user: userId, p_limit: 5 });
    if (error) return null;
    const games = rowsToGames(data as CornerRow[]);
    if (!games.length) {
      emptyUntil.set(userId, now.getTime() + EMPTY_TTL_MS);
      return null;
    }
    emptyUntil.delete(userId);
    const line = cornerContextLine(games, now);
    return line || null;
  } catch {
    return null;
  }
}
