// One call that answers one question: does the key in the vault actually ingest an error event?
//
// The key cannot be read out of the vault, so the only honest test is to use it from inside the app,
// where it is usable. This endpoint sends exactly one event with the code `selftest` and reports what
// happened. "sent" means the tracker accepted it; "not_a_dsn" means the value is not a credential
// that can ingest anything (an API token cannot), and then error reporting is not wired at all.
//
// It is reachable only with the project's service role key, it does nothing but send that one event,
// and it carries no person's content.

export type SelftestOutcome = "sent" | "failed" | "no_key" | "not_a_dsn" | "capped";

export interface SelftestDeps {
  serviceRoleKey: () => string | undefined;
  ownerUserId: () => string;
  report: (input: { userId: string; code: string; service: string }) => Promise<SelftestOutcome>;
}

export function createSelftestHandler(deps: SelftestDeps) {
  return async function handle(request: Request): Promise<Response> {
    const json = (body: unknown, status: number): Response =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    const expected = deps.serviceRoleKey() ?? "";
    const presented = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!expected || presented.length === 0 || presented !== expected) {
      return json({ error: "unauthorized" }, 401);
    }

    let userId = deps.ownerUserId();
    try {
      const body = await request.json();
      const requested = typeof body?.user_id === "string" ? body.user_id.trim() : "";
      if (requested) userId = requested;
    } catch {
      // No body is the normal case: the owner's own account is the one whose vault holds the key.
    }

    const outcome = await deps.report({ userId, code: "selftest", service: "sentry-selftest" });
    return json(
      {
        outcome,
        ingestible: outcome === "sent",
        note: outcome === "sent"
          ? "the tracker accepted one event"
          : outcome === "not_a_dsn"
            ? "the stored value is not a DSN, so it cannot ingest events; error reporting is not wired"
            : outcome === "no_key"
              ? "no key for the error tracker in this account's vault"
              : outcome === "capped"
                ? "the per-minute report budget is spent; try again in a minute"
                : "the tracker refused the event; the DSN may be revoked",
      },
      200,
    );
  };
}
