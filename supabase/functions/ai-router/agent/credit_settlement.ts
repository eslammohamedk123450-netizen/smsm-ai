/**
 * Ending the hold a turn took.
 *
 * A completed turn has already done the work, so its hold has to end up settled. An open hold is
 * not a neutral state: it keeps the person's credits reserved, the balance he sees is wrong, and
 * the turn looked normal while it happened. So every settlement gets a bounded retry, and a hold
 * whose real cost still cannot be recorded is released at zero instead of being left open.
 *
 * Nothing in this file speaks to the person. The words he reads are decided elsewhere, and none of
 * them name a hold, a cost or a database.
 */

export interface CreditSettlementRpcResult {
  data: unknown;
  error: { message: string } | null;
}

/** The router's own call to `finalize_credits`, injected so the retry and the release can be tested. */
export type CreditSettlementRpc = (args: Record<string, unknown>) => Promise<CreditSettlementRpcResult>;

export interface CreditSettlementRequest {
  rpc: CreditSettlementRpc;
  userId: string;
  taskId: string;
  /** What the turn really cost. Zero for a turn that failed before answering. */
  actualCost: number;
  inputTokens: number;
  outputTokens: number;
  modelId: number | null;
  source: string;
  /** Attempts at the real cost before the hold is released instead. Default 3. */
  attempts?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
}

export interface CreditSettlement {
  /** The hold now carries this turn's real cost. */
  settled: boolean;
  /** The hold is no longer open: released at zero, or never existed. */
  reconciled: boolean;
  /** No hold existed for this task, so nothing was owed and nothing was changed. */
  missing: boolean;
  /** What the hold ended up charging, when the database told us. */
  charged: number | null;
  /** What the hold ended up recording as the turn's cost, when the database told us. */
  actual: number | null;
  /** The database's own settlement row, untouched, for a caller that reports it upward. */
  payload?: Record<string, unknown>;
}

const RETRY_DELAYS_MS = [250, 750];

interface FinalizeOutcome {
  ok: boolean;
  missing: boolean;
  charged: number | null;
  actual: number | null;
  message: string;
  payload: Record<string, unknown>;
}

async function finalizeOnce(
  request: CreditSettlementRequest,
  cost: number,
  source: string,
): Promise<FinalizeOutcome> {
  let result: CreditSettlementRpcResult;
  try {
    result = await request.rpc({
      p_user_id: request.userId,
      p_task_id: request.taskId,
      p_actual_cost: cost,
      p_input_tokens: request.inputTokens,
      p_output_tokens: request.outputTokens,
      p_model_id: request.modelId,
      p_source: source,
    });
  } catch (error) {
    return {
      ok: false,
      missing: false,
      charged: null,
      actual: null,
      message: error instanceof Error ? error.message : String(error),
      payload: {},
    };
  }
  if (result.error) {
    return { ok: false, missing: false, charged: null, actual: null, message: result.error.message, payload: {} };
  }
  const payload = result.data && typeof result.data === "object" && !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : {};
  if (payload.success === true) {
    const charged = Number(payload.charged);
    const actual = Number(payload.actual_cost);
    return {
      ok: true,
      missing: false,
      charged: Number.isSafeInteger(charged) ? charged : null,
      actual: Number.isSafeInteger(actual) ? actual : null,
      message: "",
      payload,
    };
  }
  const reason = typeof payload.error === "string" ? payload.error : "";
  return {
    ok: false,
    missing: reason === "hold_not_found",
    charged: null,
    actual: null,
    message: reason || "settlement_refused",
    payload,
  };
}

/**
 * Settle one turn's hold, or release it.
 *
 * `settled` is the only success a caller may report: the hold carries the cost the turn really
 * spent. A hold that still refuses after the retries is released at zero, which is `reconciled` and
 * not `settled`: the credits stop being held, and the cost that could not be recorded stays in the
 * log for whoever reads it next.
 */
export async function settleCreditHold(request: CreditSettlementRequest): Promise<CreditSettlement> {
  const attempts = Math.max(1, Math.min(5, Math.trunc(request.attempts ?? 3)));
  const sleep = request.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const log = request.log ?? (() => undefined);
  let lastMessage = "";

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const outcome = await finalizeOnce(request, request.actualCost, request.source);
    if (outcome.ok) {
      return {
        settled: true,
        reconciled: false,
        missing: false,
        charged: outcome.charged,
        actual: outcome.actual,
        payload: outcome.payload,
      };
    }
    if (outcome.missing) {
      // No hold to settle: a normal case for a turn that was never billed.
      return { settled: false, reconciled: true, missing: true, charged: null, actual: null };
    }
    lastMessage = outcome.message;
    log({ event: "credit_hold_settle_failed", attempt, attempts, error: lastMessage });
    if (attempt < attempts) {
      await sleep(RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)]);
    }
  }

  const release = await finalizeOnce(request, 0, `${request.source}_released`);
  if (release.ok) {
    log({
      event: "credit_hold_released_unsettled",
      requested_cost: request.actualCost,
      error: lastMessage,
    });
    return { settled: false, reconciled: true, missing: false, charged: 0, actual: 0 };
  }
  if (release.missing) {
    log({ event: "credit_hold_released_unsettled", requested_cost: request.actualCost, error: lastMessage, missing: true });
    return { settled: false, reconciled: true, missing: true, charged: null, actual: null };
  }
  log({
    event: "credit_hold_still_open",
    requested_cost: request.actualCost,
    error: lastMessage,
    release_error: release.message,
  });
  return { settled: false, reconciled: false, missing: false, charged: null, actual: null };
}
