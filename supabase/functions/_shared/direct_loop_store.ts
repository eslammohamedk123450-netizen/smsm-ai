// supabase/functions/_shared/direct_loop_store.ts
//
// Where a loop's steps and its resume point live, over REST, with the service key the door already has.
//
// Two tables, and the shape is the point:
//   - `suly_direct_steps`: one row per step, including the steps that did not run. It carries her
//     arguments, a 200-character excerpt of what came back, the sizes, the error code, the duration
//     and the turn's wall clock at that moment. It never carries the document's own text: that is
//     already in reference_documents, and a second copy is a second place to leak from.
//   - `suly_direct_resume`: one row per conversation, replaced when a turn stops on a budget, read by
//     the next turn so it continues instead of starting over.
//
// Nothing here throws: a record that cannot be written costs the record, never the turn.

import type { LoopStepRow } from "./direct_loop.ts";

export interface LoopStoreDeps {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
}

function headers(key: string, prefer?: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...(prefer ? { Prefer: prefer } : {}),
  };
}

function base(deps: LoopStoreDeps): string {
  return `${deps.supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
}

export async function recordDirectStep(
  deps: LoopStoreDeps,
  input: { userId: string; conversationId: string | null; row: LoopStepRow },
): Promise<boolean> {
  try {
    const response = await deps.fetchImpl(`${base(deps)}/suly_direct_steps`, {
      method: "POST",
      headers: headers(deps.serviceRoleKey, "return=minimal"),
      body: JSON.stringify({
        request_id: input.row.request_id,
        user_id: input.userId,
        conversation_id: input.conversationId,
        step_index: input.row.step_index,
        tool: input.row.tool,
        args: input.row.args,
        status: input.row.status,
        output_chars: input.row.output_chars,
        output_excerpt: input.row.output_excerpt || null,
        error_code: input.row.error_code,
        duration_ms: input.row.duration_ms,
        turn_ms: input.row.turn_ms,
        // Null when the provider said nothing: a zero would be a number we would believe later.
        prompt_tokens: input.row.prompt_tokens ?? null,
        completion_tokens: input.row.completion_tokens ?? null,
        // In full, and never through the excerpt: this is the column that keeps a lost pointer from
        // hiding past a truncation.
        result_fields: input.row.result_fields ?? null,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export interface DirectResume {
  objective: string;
  done: string;
}

/** The resume point for this conversation, or null when there is none or it has expired. */
export async function readDirectResume(
  deps: LoopStoreDeps,
  input: { userId: string; conversationId: string | null; now?: Date },
): Promise<DirectResume | null> {
  if (!input.conversationId) return null;
  try {
    const response = await deps.fetchImpl(
      `${base(deps)}/suly_direct_resume?conversation_id=eq.${encodeURIComponent(input.conversationId)}&user_id=eq.${encodeURIComponent(input.userId)}&select=objective,done,expires_at`,
      { headers: headers(deps.serviceRoleKey) },
    );
    if (!response.ok) return null;
    const rows = await response.json().catch(() => null) as Array<{ objective?: unknown; done?: unknown; expires_at?: unknown }> | null;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || typeof row.objective !== "string" || typeof row.done !== "string") return null;
    const expires = typeof row.expires_at === "string" ? Date.parse(row.expires_at) : NaN;
    if (Number.isFinite(expires) && expires < (input.now ?? new Date()).getTime()) return null;
    return { objective: row.objective, done: row.done };
  } catch {
    return null;
  }
}

/** Replaces the resume point for this conversation. Two hours, because a resume is a continuation, not a to-do list. */
export async function writeDirectResume(
  deps: LoopStoreDeps,
  input: { userId: string; conversationId: string | null; resume: DirectResume; now?: Date },
): Promise<boolean> {
  if (!input.conversationId) return false;
  const now = input.now ?? new Date();
  try {
    const response = await deps.fetchImpl(`${base(deps)}/suly_direct_resume?on_conflict=conversation_id`, {
      method: "POST",
      headers: headers(deps.serviceRoleKey, "resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify({
        conversation_id: input.conversationId,
        user_id: input.userId,
        objective: input.resume.objective.slice(0, 1000),
        done: input.resume.done.slice(0, 2000),
        created_at: now.toISOString(),
        expires_at: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** The resume row is spent once it has been used: a continuation that keeps firing is a loop. */
export async function clearDirectResume(
  deps: LoopStoreDeps,
  input: { conversationId: string | null },
): Promise<boolean> {
  if (!input.conversationId) return false;
  try {
    const response = await deps.fetchImpl(
      `${base(deps)}/suly_direct_resume?conversation_id=eq.${encodeURIComponent(input.conversationId)}`,
      { method: "DELETE", headers: headers(deps.serviceRoleKey, "return=minimal") },
    );
    return response.ok;
  } catch {
    return false;
  }
}
