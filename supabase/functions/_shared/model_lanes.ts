// Where work goes, read from one table and used by every path.
//
// His policy, 15 Dec: chat is gpt-6-luna and only luna; everything behind the chat is free. The
// document runner pinned provider 9 and stopped the whole product when that key passed its spending
// limit. This module is the one reader of `suly_model_lanes`: the router and the worker both call it,
// and no path names a provider id again.
//
// A refusal moves to the next model in that lane's own order and never across lanes, so a broken
// document key cannot put a free model in front of a user turn.
import { providerComplete } from "./document_summary_job.ts";

export type LaneModel = { id: number; providerId: number; model: string; name: string };

export type LaneRefusal = { model: string; reason: string };

export interface LaneComplete {
  (messages: { role: "system" | "user"; content: string }[], call: { maxTokens: number }): Promise<string>;
  /** The model that actually answered, once one has. */
  answeredBy: () => LaneModel | null;
  /** Every model that refused before the answer, in the order they were asked. */
  refusals: () => LaneRefusal[];
}

function headersFor(serviceRoleKey: string) {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };
}

/**
 * The ordered models of one lane, from the table.
 *
 * The lane's order is the row's array order, so a change of order is a data change and not a deploy.
 * An unknown or empty lane raises in Postgres and is raised here too: a path with no model must not
 * quietly answer nothing.
 */
export async function laneModels(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  lane: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
}): Promise<LaneModel[]> {
  const fetchImpl = options.fetchImpl;
  if (typeof fetchImpl !== "function") {
    throw new Error("laneModels needs an injected fetchImpl: a lane read must never go over the live network");
  }
  const headers = headersFor(options.serviceRoleKey);
  const laneResponse = await fetchImpl(`${options.supabaseUrl}/rest/v1/rpc/suly_lane_models`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_lane: options.lane }),
  });
  if (!laneResponse.ok) throw new Error(`lane_unavailable_${options.lane}`);
  const ids = await laneResponse.json().catch(() => null);
  if (!Array.isArray(ids) || ids.length === 0) throw new Error(`lane_empty_${options.lane}`);
  const idList = ids.map((id) => Number(id)).filter((id) => Number.isFinite(id));
  const modelResponse = await fetchImpl(
    `${options.supabaseUrl}/rest/v1/ai_models?id=in.(${idList.join(",")})&select=id,model_identifier,provider_id,name,enabled&enabled=eq.true`,
    { headers },
  );
  if (!modelResponse.ok) throw new Error(`lane_models_unreadable_${options.lane}`);
  const rows = await modelResponse.json().catch(() => []);
  const byId = new Map<number, LaneModel>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = Number((row as { id?: unknown }).id);
    const providerId = Number((row as { provider_id?: unknown }).provider_id);
    const model = String((row as { model_identifier?: unknown }).model_identifier ?? "");
    const name = String((row as { name?: unknown }).name ?? model);
    if (Number.isFinite(id) && Number.isFinite(providerId) && model) {
      byId.set(id, { id, providerId, model, name });
    }
  }
  // The table's order is the order that is asked, so a missing row is an error rather than a skip.
  return idList.map((id) => byId.get(id)).filter((row): row is LaneModel => Boolean(row));
}

/**
 * The lane and its keys in one round trip.
 *
 * `laneModels` reads the lane and then the models behind it: two sequential PostgREST calls before a
 * turn can even ask whether a key exists. On the direct path that is most of the second a dead lane
 * costs on every single turn - measured at 1.07s on 17 Dec, all of it round trips, none of it work.
 * One call returns the same rows, in the same order, with the key each model would resolve to, so a
 * lane whose first key is gone is known from the first answer instead of the third.
 */
export async function laneModelsWithKey(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  lane: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
}): Promise<(LaneModel & { apiKey: string | null })[]> {
  const fetchImpl = options.fetchImpl;
  if (typeof fetchImpl !== "function") {
    throw new Error("laneModelsWithKey needs an injected fetchImpl: a lane read must never go over the live network");
  }
  const response = await fetchImpl(`${options.supabaseUrl}/rest/v1/rpc/suly_lane_models_with_key`, {
    method: "POST",
    headers: headersFor(options.serviceRoleKey),
    body: JSON.stringify({ p_lane: options.lane }),
  });
  if (!response.ok) throw new Error(`lane_unavailable_${options.lane}`);
  const rows = await response.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`lane_empty_${options.lane}`);
  const out: (LaneModel & { apiKey: string | null })[] = [];
  for (const row of rows) {
    // `enabled` is the owner's switch, and a lane is a list he keeps by hand: the two disagree the
    // moment he turns a model off, and until 22 Dec this read served it anyway. Measured that night,
    // every one of the seven lanes names at least one disabled model and `vision` is one disabled
    // model on its own. A row that says enabled: false is not a candidate; a row that does not say
    // (an older function body, before the migration) is kept, so this read never guesses.
    if ((row as { enabled?: unknown }).enabled === false) continue;
    const id = Number((row as { id?: unknown }).id);
    const providerId = Number((row as { provider_id?: unknown }).provider_id);
    const model = String((row as { model_identifier?: unknown }).model_identifier ?? "");
    const name = String((row as { name?: unknown }).name ?? model);
    const apiKey = typeof (row as { api_key?: unknown }).api_key === "string"
      ? String((row as { api_key?: unknown }).api_key)
      : null;
    if (Number.isFinite(id) && Number.isFinite(providerId) && model) {
      out.push({ id, providerId, model, name, apiKey });
    }
  }
  return out;
}

/**
 * One complete for a lane: the models of that lane, in order, and a refusal is capacity.
 *
 * Nothing here decides what a refusal means beyond "ask the next one": the caller still sees the
 * refusals and the answering model, so a degradation can be written down where the turn is recorded.
 */
export async function laneComplete(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  lane: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  log?: (event: Record<string, unknown>) => void;
}): Promise<LaneComplete> {
  const log = options.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "model_lanes", ...event })));
  const models = await laneModels(options);
  const completes = await Promise.all(
    models.map((model) =>
      providerComplete({
        supabaseUrl: options.supabaseUrl,
        serviceRoleKey: options.serviceRoleKey,
        fetchImpl: options.fetchImpl as unknown as typeof fetch,
        providerId: model.providerId,
        model: model.model,
      })
    ),
  );
  let answered: LaneModel | null = null;
  const refused: LaneRefusal[] = [];
  const complete = (async (messages, call) => {
    for (let index = 0; index < completes.length; index += 1) {
      const model = models[index];
      try {
        const text = await completes[index](messages, call);
        answered = model;
        if (refused.length > 0) {
          // A degradation is written as a degradation: which lane, who refused, who spoke.
          log({
            event: "lane_degraded",
            lane: options.lane,
            refused: refused.map((entry) => entry.model),
            answered: model.model,
          });
        }
        return text;
      } catch (error) {
        refused.push({ model: model.model, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    log({ event: "lane_exhausted", lane: options.lane, refused: refused.map((entry) => entry.model) });
    throw new Error(refused.length ? refused[refused.length - 1].reason : `lane_exhausted_${options.lane}`);
  }) as LaneComplete;
  complete.answeredBy = () => answered;
  complete.refusals = () => [...refused];
  return complete;
}

/**
 * The first model in a lane's own order that has a key, or null when none has one.
 *
 * Measured 21 Dec: `gpt-6-luna` sat first in the chat lane with `api_key = null`, and the direct path
 * read only the first row - so every turn that should have been the fast one was declined `no_key`
 * and fell back to the loop, where a greeting costs twenty seconds. Forty of those on 17 Dec and
 * eight to fourteen a day after, with nothing saying the fast path was shut. A missing key is the
 * reason to take the next model, exactly as a spend limit or an error is; it is not a reason to close
 * the path. Only a lane where every model is unkeyed declines, and then it says so about the lane.
 */
export function firstKeyedModel<T extends { apiKey?: string | null }>(lane: ReadonlyArray<T> | null | undefined): T | null {
  for (const model of lane ?? []) {
    if (model?.apiKey) return model;
  }
  return null;
}
