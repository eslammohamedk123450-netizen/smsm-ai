// supabase/functions/ai-router/agent/staged_flag.ts
//
// One switch for the staged agent loop, read from one place. Off unless the account is named.
//
// STAGED_LOOP_USERS holds a comma-separated list of user ids, or "*" for every account. Absent or
// empty means off, and that is the default in every environment: nothing has to be removed to turn
// the loop off again, and a rollback is the same edit as the switch-on.
//
// This module is deliberately dependency-free: index.ts imports it on every request, and a turn
// that does not use the loop must not load the loop.

export type EnvReader = (key: string) => string | undefined;

export const STAGED_LOOP_SWITCH = "STAGED_LOOP_USERS";

/** The words a failed staged turn sends. Never empty, never a claim that something was done. */
export const STAGED_TURN_ERROR =
  "معلش، حصلت مشكلة في تشغيل الطلب ده عندي، وما عنديش إجابة أبعتهالك. جرّب تبعته تاني بعد شوية.";

/**
 * How a staged turn is recorded on the request row.
 *
 * A turn that failed must not be finalized as "completed": the row is what any later count of
 * failures reads, and an error that lives only in the metadata makes that count wrong.
 */
export function stagedRequestOutcome(status: "completed" | "error"): { status: "completed" | "failed"; errorCode: string | null } {
  return status === "completed" ? { status: "completed", errorCode: null } : { status: "failed", errorCode: "staged_turn_failed" };
}

const OFF_VALUES = new Set(["", "off", "0", "false", "no"]);

function readEnv(key: string): string | undefined {
  try {
    return Deno.env.get(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The accounts the switch names. Empty when it is off. */
export function stagedLoopAccounts(env: EnvReader = readEnv): string[] {
  const raw = (env(STAGED_LOOP_SWITCH) ?? "").trim();
  if (raw === "*") return ["*"];
  if (OFF_VALUES.has(raw.toLowerCase())) return [];
  return raw.split(",").map((value) => value.trim()).filter((value) => value.length > 0);
}

/** True only for an account the switch names. Every other account keeps today's path. */
export function stagedLoopEnabled(userId: string, env: EnvReader = readEnv): boolean {
  const accounts = stagedLoopAccounts(env);
  if (accounts.length === 0) return false;
  if (accounts.includes("*")) return true;
  return accounts.includes(userId);
}
