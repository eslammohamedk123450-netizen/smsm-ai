/**
 * A fake PostgREST for the device tables, so the approval tests never touch a network.
 *
 * It answers the four queries device-approval.ts makes and keeps the rows in memory, so a
 * test can assert what was written, not only what was returned.
 */

export interface FakeJob {
  id: string;
  user_id: string;
  status: string;
  approval_expires_at: string | null;
  decision?: string | null;
  decided_at?: string | null;
  finished_at?: string | null;
  result?: unknown;
}

export interface FakeDeviceDb {
  links: { telegram_user_id: number; user_id: string; revoked_at: string | null }[];
  jobs: FakeJob[];
  calls: string[];
  patches: { path: string; body: Record<string, unknown> }[];
}

export function fakeDeviceDb(seed: {
  links?: FakeDeviceDb["links"];
  jobs?: FakeJob[];
} = {}): FakeDeviceDb {
  return {
    links: seed.links ?? [],
    jobs: seed.jobs ?? [],
    calls: [],
    patches: [],
  };
}

export function jobRow(overrides: Partial<FakeJob> = {}): FakeJob {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    user_id: "user-1",
    status: "waiting_approval",
    approval_expires_at: new Date(Date.now() + 60_000).toISOString(),
    decision: null,
    ...overrides,
  };
}

export function fakeFetch(db: FakeDeviceDb) {
  return (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const query = url.searchParams;
    db.calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);

    if (init?.method === "PATCH" && url.pathname === "/rest/v1/device_bridge_jobs") {
      const id = (query.get("id") ?? "").replace(/^eq\./, "");
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      db.patches.push({ path: url.pathname, body });
      const job = db.jobs.find((row) => row.id === id);
      if (job) Object.assign(job, body);
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    if (url.pathname === "/rest/v1/telegram_links") {
      const telegramUserId = Number((query.get("telegram_user_id") ?? "").replace(/^eq\./, ""));
      const rows = db.links
        .filter((link) => link.telegram_user_id === telegramUserId && link.revoked_at === null)
        .map((link) => ({ user_id: link.user_id }));
      return Promise.resolve(new Response(JSON.stringify(rows), { status: 200 }));
    }

    if (url.pathname === "/rest/v1/device_bridge_jobs") {
      if (query.get("id")) {
        const id = (query.get("id") ?? "").replace(/^eq\./, "");
        const rows = db.jobs.filter((job) => job.id === id).map((job) => ({
          id: job.id,
          user_id: job.user_id,
          status: job.status,
          approval_expires_at: job.approval_expires_at,
        }));
        return Promise.resolve(new Response(JSON.stringify(rows), { status: 200 }));
      }
      const userId = (query.get("user_id") ?? "").replace(/^eq\./, "");
      const status = (query.get("status") ?? "").replace(/^eq\./, "");
      const rows = db.jobs
        .filter((job) => job.user_id === userId && job.status === status)
        .map((job) => ({ id: job.id }));
      return Promise.resolve(new Response(JSON.stringify(rows), { status: 200 }));
    }

    return Promise.resolve(new Response("{}", { status: 404 }));
  };
}
