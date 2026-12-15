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
  fetchImpl?: typeof fetch;
  finishJob: (input: { status: "completed" | "failed"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string }) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
}

/** The provider the direct path answers on. One model for the reply and its judgement. */
const JUDGEMENT_PROVIDER_ID = 9;
const JUDGEMENT_MODEL = "gpt-6-luna";

interface Resolved {
  key: string;
  endpoint: string;
}

async function resolveProvider(deps: MemoryJudgementJobDeps): Promise<Resolved | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const headers = {
    apikey: deps.serviceRoleKey,
    Authorization: `Bearer ${deps.serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  try {
    const keyResponse = await fetchImpl(`${deps.supabaseUrl}/rest/v1/rpc/suly_service_get_active_provider_key`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_provider_id: JUDGEMENT_PROVIDER_ID, p_model_identifier: JUDGEMENT_MODEL }),
    });
    if (!keyResponse.ok) return null;
    const rows = await keyResponse.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : rows;
    const key = typeof row?.api_key === "string" ? row.api_key : "";
    if (!key) return null;
    let endpoint = "https://tokenharbor.ai/v1/chat/completions";
    const providerResponse = await fetchImpl(
      `${deps.supabaseUrl}/rest/v1/ai_providers?id=eq.${JUDGEMENT_PROVIDER_ID}&select=base_url`,
      { headers },
    );
    if (providerResponse.ok) {
      const providers = await providerResponse.json().catch(() => []);
      const base = Array.isArray(providers) ? providers[0]?.base_url : null;
      if (typeof base === "string" && base.trim()) endpoint = `${base.trim().replace(/\/+$/, "")}/chat/completions`;
    }
    return { key, endpoint };
  } catch {
    return null;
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
  if (!message.trim()) {
    await deps.finishJob({ status: "failed", errorCode: "empty_message", errorMessage: "The job carries no message to judge." });
    return { status: "failed", written: 0, reason: "empty_message" };
  }
  const provider = await resolveProvider(deps);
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
      model: JUDGEMENT_MODEL,
      endpoint: provider.endpoint,
      key: provider.key,
      fetchImpl: deps.fetchImpl ?? fetch,
      knownText,
    });
    log({ event: "judged", job_id: job.id, written });
    await deps.finishJob({ status: "completed", result: { written } });
    return { status: "completed", written };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
    log({ event: "judgement_failed", job_id: job.id, reason });
    await deps.finishJob({ status: "failed", errorCode: "judgement_failed", errorMessage: reason });
    return { status: "failed", written: 0, reason };
  }
}
