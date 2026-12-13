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
    const { error } = await this.#client.from("device_pairings").upsert(pairing, { onConflict: "code" });
    if (error) throw new Error(`pairing write failed: ${error.message}`);
    return pairing;
  }

  async getPairing(code: string) {
    const { data, error } = await this.#client
      .from("device_pairings").select("*").eq("code", code).maybeSingle();
    if (error) throw new Error(`pairing read failed: ${error.message}`);
    return data ?? null;
  }

  async putDevice(device: Record<string, unknown>) {
    const { error } = await this.#client.from("device_bridge_devices").upsert(device, { onConflict: "id" });
    if (error) throw new Error(`device write failed: ${error.message}`);
    return device;
  }

  async getDevice(id: string) {
    const { data, error } = await this.#client
      .from("device_bridge_devices").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`device read failed: ${error.message}`);
    return data ?? null;
  }

  async listDevicesForUser(userId: string) {
    const { data, error } = await this.#client
      .from("device_bridge_devices").select("*").eq("user_id", userId).is("revoked_at", null);
    if (error) throw new Error(`device list failed: ${error.message}`);
    return data ?? [];
  }

  async putJob(job: Record<string, unknown>) {
    // `seq` is an identity column; sending it back would be refused.
    const { seq: _seq, ...row } = job as Record<string, any>;
    const { error } = await this.#client.from("device_bridge_jobs").upsert(row, { onConflict: "id" });
    if (error) throw new Error(`job write failed: ${error.message}`);
    return job;
  }

  async getJob(id: string) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`job read failed: ${error.message}`);
    return data ?? null;
  }

  async listJobsForDevice(deviceId: string, limit = 20) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*").eq("device_id", deviceId)
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw new Error(`job list failed: ${error.message}`);
    return data ?? [];
  }

  async listPendingApprovals(deviceId: string) {
    const { data, error } = await this.#client
      .from("device_bridge_jobs").select("*")
      .eq("device_id", deviceId).eq("status", "waiting_approval");
    if (error) throw new Error(`approval list failed: ${error.message}`);
    return data ?? [];
  }

  /** One machine, one job, and the database decides which poller wins. */
  async takeJob(deviceId: string, waitMs: number) {
    const deadline = Date.now() + Math.max(0, waitMs);
    for (;;) {
      const { data, error } = await this.#client.rpc("suly_device_take_job", { p_device_id: deviceId });
      if (error) throw new Error(`take_job failed: ${error.message}`);
      const row = Array.isArray(data) ? data[0] : data;
      if (row) return row;
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, this.#pollMs));
    }
  }
}
