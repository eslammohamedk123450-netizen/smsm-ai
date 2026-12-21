/**
 * The row that exists before the reply does.
 *
 * The owner's rule, from 15 Dec: she may only say a thing is remembered when it is. The judgement
 * that decides whether a turn taught anything worth keeping costs a model call (2-5s measured), and
 * that cannot ride on the reply. An insert can: it is one row, milliseconds.
 *
 * So the turn splits in two:
 *
 *   - On the reply's path, `stampTurnMemory` writes what he said as a provisional row. It carries a
 *     `stamp-` key and `loads_into_context = false`, so the block never shows a raw sentence as a
 *     fact. It returns the row's id, or null when the write did not land - and null is the answer the
 *     reply must respect: no row, no claim.
 *   - After the reply, the judgement runs as it does today and each memory it finds settles the
 *     stamp through `settleStampedMemory`: a new fact renames the row, an existing fact folds the
 *     stamp into the row that is already there. `dropStampedMemory` is for a turn that taught
 *     nothing worth keeping.
 *
 * A duplicate that lives for two seconds is invisible; a duplicate that lives forever is the bug
 * measured tonight.
 */

import { isProbeConversation } from "./memory_provenance.ts";

/** The reason, in one line, whatever shape the error came in. */
function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown })?.message;
  return String(message ?? error ?? "unknown").slice(0, 200);
}

export interface StampStore {
  rpc?(name: string, params: Record<string, unknown>): Promise<{ data?: unknown; error?: unknown }>;
}

export interface StampedTurn {
  /** The provisional row, or null when the insert did not land. */
  stampId: string | null;
  /** True only when the row is in the table, which is the only thing a save claim may rest on. */
  saved: boolean;
  /** True when there was something to save and the write was tried. Distinguishes "nothing to save". */
  attempted: boolean;
}

/** Write the turn's own words as a provisional row. Milliseconds, and it never throws. */
export async function stampTurnMemory(
  store: unknown,
  input: { userId: string; message: string; sourceRef: string; surface?: string | null },
): Promise<StampedTurn> {
  const content = String(input.message ?? "").trim();
  if (content.length < 3) return { stampId: null, saved: false, attempted: false };
  // Same rule as the fact writer: a probe's conversation is not where a person is remembered from.
  // `attempted` stays false, so the turn is not told a save failed - there was never one to make.
  if (await isProbeConversation(store, input.sourceRef)) {
    return { stampId: null, saved: false, attempted: false };
  }
  const rpc = (store as StampStore)?.rpc;
  if (typeof rpc !== "function") return { stampId: null, saved: false, attempted: false };
  try {
    const { data, error } = await rpc.call(store, "suly_memory_stamp", {
      p_user_id: input.userId,
      p_content: content,
      p_source_ref: input.sourceRef,
      p_surface: input.surface ?? null,
    });
    // A path that swallows its own errors leaves the next person inferring, which is how a read at
    // 12s became "the insert fails for this account" on 19 Dec. One line, with the reason.
    if (error) {
      console.warn(JSON.stringify({ fn: "memory_stamp", insert_failed: errorMessage(error) }));
      return { stampId: null, saved: false, attempted: true };
    }
    const id = typeof data === "string" ? data : null;
    return { stampId: id, saved: id !== null, attempted: true };
  } catch (error) {
    console.warn(JSON.stringify({ fn: "memory_stamp", insert_failed: errorMessage(error) }));
    return { stampId: null, saved: false, attempted: true };
  }
}

/** Turn a stamp into the fact the judgement named, or fold it into the row that fact already has. */
export async function settleStampedMemory(
  store: unknown,
  input: {
    userId: string;
    stampId: string;
    content: string;
    memoryKey: string;
    kind?: string;
    importance?: number;
    /** The message the fact was read from, and the words inside it. See account_memory. */
    sourceMessageId?: string | null;
    sourceExcerpt?: string | null;
  },
): Promise<string | null> {
  const rpc = (store as StampStore)?.rpc;
  if (typeof rpc !== "function") return null;
  try {
    const { data, error } = await rpc.call(store, "suly_memory_settle", {
      p_user_id: input.userId,
      p_stamp_id: input.stampId,
      p_content: input.content,
      p_memory_key: input.memoryKey,
      p_kind: input.kind ?? "fact",
      p_importance: input.importance ?? 3,
      p_source_message_id: input.sourceMessageId ?? null,
      p_source_excerpt: input.sourceExcerpt ?? null,
    });
    if (error) return null;
    return typeof data === "string" ? data : null;
  } catch {
    return null;
  }
}

/** A turn that taught nothing worth keeping leaves no row behind. */
export async function dropStampedMemory(store: unknown, input: { userId: string; stampId: string }): Promise<boolean> {
  const rpc = (store as StampStore)?.rpc;
  if (typeof rpc !== "function") return false;
  try {
    const { data, error } = await rpc.call(store, "suly_memory_stamp_drop", {
      p_user_id: input.userId,
      p_stamp_id: input.stampId,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}
