// The memory judgement as a queued job.
//
// The judgement runs after a reply has gone out, so the turn cannot wait for it. It used to be a bare
// promise, and on 15 Dec the same plain fact stored on two turns and vanished on the third: the turns
// whose judgement answered in 83ms and 195ms kept the row, the one that took 1138ms lost it, because a
// promise nobody holds dies with the response. Holding it with EdgeRuntime.waitUntil helps and is not
// durable. This is: the turn writes a job row, the worker owns the work, and a slow provider costs the
// reply nothing and the memory nothing.
//
// The write is the same `rememberWhatMatters` every other surface uses, so there is still one writer
// and one rule. A duplicate run is harmless: the store keys a row on its subject and attribute and
// upserts, so the second write lands on the first row instead of beside it.

import { rememberWhatMatters } from "./memory_judgement.ts";
import { laneModels } from "./model_lanes.ts";

export interface MemoryJudgementJob {
  id: string;
  user_id: string;
  payload: Record<string, unknown> | null;
}

export interface MemoryJudgementJobDeps {
  /** Service role: the account's memory and the provider key are closed to clients. */
  client: any;
  supabaseUrl: string;
  serviceRoleKey: string;
  /**
   * Required: the judgement reads a provider over the network, and a job that falls through to the
   * global fetch is a job whose test verdict depends on the network. The worker passes `fetch`.
   */
  fetchImpl: typeof fetch;
  finishJob: (input: { status: "completed" | "failed"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string }) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
}

interface Resolved {
  key: string;
  endpoint: string;
  model: string;
}

/**
 * The judgement's model, from the lane table.
 *
 * This file used to name provider 9 and one model id, which is the same bug the document runner had
 * when that key hit its spending limit and the product stopped remembering: a model written in code
 * cannot move to the next row when the first one is out of credit. The lane is `judgement`, and a
 * lane that cannot be read is a job that finishes failed with the reason rather than a call on a
 * model this file picked.
 */
async function resolveProvider(
  deps: MemoryJudgementJobDeps,
  fetchImpl: typeof fetch,
): Promise<Resolved | null> {
  let lane: { id: number; providerId: number; model: string; name: string }[];
  try {
    lane = await laneModels({
      supabaseUrl: deps.supabaseUrl,
      serviceRoleKey: deps.serviceRoleKey,
      lane: "judgement",
      fetchImpl,
    });
  } catch {
    return null;
  }
  const first = lane[0];
  if (!first) return null;
  const headers = {
    apikey: deps.serviceRoleKey,
    Authorization: `Bearer ${deps.serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  try {
    const keyResponse = await fetchImpl(`${deps.supabaseUrl}/rest/v1/rpc/suly_service_get_active_provider_key`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_provider_id: first.providerId, p_model_identifier: first.model }),
    });
    if (!keyResponse.ok) return null;
    const rows = await keyResponse.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : rows;
    const key = typeof row?.api_key === "string" ? row.api_key : "";
    if (!key) return null;
    let endpoint = "";
    const providerResponse = await fetchImpl(
      `${deps.supabaseUrl}/rest/v1/ai_providers?id=eq.${first.providerId}&select=base_url`,
      { headers },
    );
    if (providerResponse.ok) {
      const providers = await providerResponse.json().catch(() => []);
      const base = Array.isArray(providers) ? providers[0]?.base_url : null;
      if (typeof base === "string" && base.trim()) endpoint = `${base.trim().replace(/\/+$/, "")}/chat/completions`;
    }
    if (!endpoint) return null;
    return { key, endpoint, model: first.model };
  } catch {
    return null;
  }
}


/**
 * Close the attempt row the turn left as `queued`.
 *
 * A deferred write recorded as `queued` is a promise, and a promise with no one to keep it is worse
 * than a failure: the row would read `queued` forever and no count of anything would notice. The job
 * that finally asks the judgement is the one that knows the answer, so it closes the row with the
 * real outcome. Idempotent: the row is found by its own code, and closing it clears that code.
 *
 * The row is in `ai_model_attempt_logs`, because that is where the turn wrote it: `recordAttempt`
 * posts to the `record_ai_model_attempt` RPC, and the RPC inserts there. This function used to name
 * `suly_message_model_log`, which has no `turn_id` column at all - so every close was rejected by
 * PostgREST, logged as `queued_attempt_not_closed`, and the row stayed `queued` for good. The fake
 * client in the tests had no `from`, so nothing ever asked.
 */
async function closeQueuedAttempt(
  deps: MemoryJudgementJobDeps,
  turnId: string | null,
  outcome: { status: "success" | "error"; errorCode?: string | null; reason?: string | null },
  log: (event: Record<string, unknown>) => void,
): Promise<void> {
  // The turn's own message id is the key, not the conversation: one conversation holds many turns and
  // closing by conversation would close whichever queued row was written last.
  if (!turnId) return;
  const table = (deps.client as unknown as {
    from?: (name: string) => {
      update?: (values: Record<string, unknown>) => {
        eq: (column: string, value: unknown) => {
          eq: (column: string, value: unknown) => {
            eq: (column: string, value: unknown) => Promise<{ error?: { message?: string } | null }>;
          };
        };
      };
    };
  })?.from?.("ai_model_attempt_logs");
  if (!table?.update) return;
  try {
    const { error } = await table
      .update({ attempt_status: outcome.status, error_code: outcome.errorCode ?? null })
      .eq("turn_id", turnId)
      // The turn's model call is an attempt row of its own, on the same `turn_id`. The code is what
      // tells the two apart: without it this would overwrite the row that records the answer.
      .eq("error_code", "memory_write_queued")
      // And only while it is still queued: a row another run already closed is not reopened.
      .eq("attempt_status", "queued");
    if (error) throw new Error(error.message ?? "update failed");
  } catch (error) {
    log({
      event: "queued_attempt_not_closed",
      turn_id: turnId,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Run one queued judgement. Never throws: a job that cannot ask the provider is finished `failed`
 * with the reason, and the turn it belongs to is long delivered either way.
 */
export async function runMemoryJudgementJob(
  deps: MemoryJudgementJobDeps,
  job: MemoryJudgementJob,
): Promise<{ status: "completed" | "failed"; written: number; reason?: string }> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "memory_judgement_job", ...event })));
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const message = typeof payload.message === "string" ? payload.message : "";
  const answer = typeof payload.answer === "string" ? payload.answer : "";
  const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
  const surface = typeof payload.surface === "string" ? payload.surface : null;
  const knownText = typeof payload.known_text === "string" ? payload.known_text : null;
  const messageId = typeof payload.message_id === "string" ? payload.message_id : null;
  if (!message.trim()) {
    await deps.finishJob({ status: "failed", errorCode: "empty_message", errorMessage: "The job carries no message to judge." });
    return { status: "failed", written: 0, reason: "empty_message" };
  }
  const fetchImpl = deps.fetchImpl;
  if (typeof fetchImpl !== "function") {
    throw new Error("runMemoryJudgementJob needs an injected fetchImpl: the judgement must never read over the live network");
  }
  const provider = await resolveProvider(deps, fetchImpl);
  if (!provider) {
    await deps.finishJob({ status: "failed", errorCode: "provider_unavailable", errorMessage: "No provider key for the judgement." });
    return { status: "failed", written: 0, reason: "provider_unavailable" };
  }
  try {
    const written = await rememberWhatMatters(deps.client, {
      userId: job.user_id,
      message,
      answer,
      conversationId,
      surface,
      messageId,
      model: provider.model,
      endpoint: provider.endpoint,
      key: provider.key,
      fetchImpl,
      knownText,
    });
    log({ event: "judged", job_id: job.id, written });
    await deps.finishJob({ status: "completed", result: { written } });
    await closeQueuedAttempt(deps, messageId, { status: "success" }, log);
    return { status: "completed", written };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
    log({ event: "judgement_failed", job_id: job.id, reason });
    await deps.finishJob({ status: "failed", errorCode: "judgement_failed", errorMessage: reason });
    await closeQueuedAttempt(deps, messageId, { status: "error", errorCode: "judgement_failed", reason }, log);
    return { status: "failed", written: 0, reason };
  }
}
