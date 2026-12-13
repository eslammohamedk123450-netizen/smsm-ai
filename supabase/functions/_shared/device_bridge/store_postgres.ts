// The Postgres side of the relay: the same store the memory implementation provides, against
// the tables in 20261213020000_device_bridge.sql. Everything here runs as service_role.
//
// Only two operations are not plain CRUD:
//   * takeJob  goes through suly_device_take_job, so two pollers on one machine cannot both
//              be handed the same command
//   * the long poll is a short loop here rather than a held connection, because an edge
//              function invocation should not sit inside a Postgres transaction

type Client = {
  from: (table: string) => any;
  rpc: (fn: string, params?: Record<string, unknown>) => Promise<{ data: any; error: any }>;
};

/**
 * The protocol keeps time as epoch milliseconds; Postgres wants timestamptz. The conversion
 * lives here and nowhere else, so the rules in core.mjs stay the same in both stores.
 */
const TIME_COLUMNS = [
  "created_at",
  "last_seen_at",
  "disconnected_at",
  "revoked_at",
  "expires_at",
  "linked_at",
  "decided_at",
  "approval_expires_at",
  "leased_at",
  "lease_expires_at",
  "finished_at",
] as const;

function toRow<T extends Record<string, unknown>>(row: T): T {
  const copy: Record<string, unknown> = { ...row };
  for (const column of TIME_COLUMNS) {
    const value = copy[column];
    if (typeof value === "number") copy[column] = new Date(value).toISOString();
  }
  return copy as T;
}

function fromRow<T>(row: T | null): T | null {
  if (!row || typeof row !== "object") return row;
  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const column of TIME_COLUMNS) {
    const value = copy[column];
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) copy[column] = parsed;
    }
  }
  return copy as T;
}

export class PostgresStore {
  #client: Client;
  #pollMs: number;

  constructor(client: Client, { pollMs = 400 } = {}) {
    this.#client = client;
    this.#pollMs = pollMs;
  }

  id(_prefix: string) {
    return crypto.randomUUID();
  }

  async putPairing(pairing: Record<string, unknown>) {
    const { error } = await this.#client.from("device_pairings").upsert(toRow(pairing), { onConflict: "code" });
    if (error) throw new Error(`pairing write failed: ${error.message}`);
    return pairing;
  }

  async getPairing(code: string) {
    const { data, error } = await this.#client
      .from("device_pairings").select("*").eq("code", code).maybeSingle();
    if (error) throw new Error(`pairing read failed: ${error.message}`);
    return fromRow(data ?? null);
  }

  async putDevice(device: Record<string, unknown>) {
    const { error } = await this.#client.from("device_bridge_devices").upsert(toRow(device), { onConflict: "id" });
    if (error) throw new Error(`device write failed: ${error.message}`);
    return device;
  }

  async getDevice(id: string) {
    const { data, error } = await this.#client
      .from("device_bridge_devices").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`device read failed: ${error.message}`);
    return fromRow(data ?? null);
  }

  async listDevicesForUser(userId: string) {
    const { data, error } = await this.#client
      .from("device_bridge_devices").select("*").eq("user_id", userId).is("revoked_at", null);
    if (error) throw new Error(`device list failed: ${error.message}`);
    return (data ?? []).map((row: unknown) => fromRow(row));
  }

  async putJob(job: Record<string, unknown>) {
    // `seq` is an identity column, and `created_seq` is the memory store's ordering counter:
    // neither is a column here, and sending either back would be refused.
    const { seq: _seq, created_seq: _createdSeq, ...row } = job as Record<string, any>;
    const { error } = await this.#client.from("device_bridge_jobs").upsert(toRow(row), { onConflict: "id" });
    if (error) throw new Error(`job write failed: ${error.message}`);
    return job;
  }

  async getJob(id: string) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`job read failed: ${error.message}`);
    return fromRow(data ?? null);
  }

  async listJobsForDevice(deviceId: string, limit = 20) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*").eq("device_id", deviceId)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw new Error(`job list failed: ${error.message}`);
    return (data ?? []).map((row: unknown) => fromRow(row));
  }

  async listPendingApprovals(deviceId: string) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*")
      .eq("device_id", deviceId).eq("status", "waiting_approval");
    if (error) throw new Error(`approval list failed: ${error.message}`);
    return (data ?? []).map((row: unknown) => fromRow(row));
  }

  /** One machine, one job, and the database decides which poller wins. */
  async takeJob(deviceId: string, waitMs: number) {
    const deadline = Date.now() + Math.max(0, waitMs);
    for (;;) {
      const { data, error } = await this.#client.rpc("suly_device_take_job", { p_device_id: deviceId });
      if (error) throw new Error(`take_job failed: ${error.message}`);
      const row = Array.isArray(data) ? data[0] : data;
      if (row) return fromRow(row);
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, this.#pollMs));
    }
  }
}
