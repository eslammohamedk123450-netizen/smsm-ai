// The store behind the two ports: tiered memory and task state, in the user's own database.
//
// The rules live in `memory_tiers.ts` and `task_state.ts` and know nothing about a table. This file
// is the only place that touches one, and it takes the client in, so a test can prove the whole
// path with a fake and nothing leaves the user's own store.
//
// Two decisions worth naming:
//   * A memory row with no source is not written. Every row carries the turn that wrote it, so a
//     remembered line can always be traced back to the words that produced it.
//   * A task item is keyed by a hash of what finishing it means, not by the turn's own task id.
//     Task ids are per-turn ("t1"); without a stable key, yesterday's open item and today's would
//     overwrite each other and "what is still open" would be whatever the last turn happened to say.

import type { MemoryPort, MemoryRecord, MemoryTier } from "./memory_tiers.ts";
import type { StateItem, TaskStatePort } from "./task_state.ts";

/** An embedding for a query, or null when no provider is available: reads then fall back to recency. */
export type Embedder = (text: string) => Promise<number[] | null>;

export interface StoreInput {
  supabase: any;
  userId: string;
  /** Optional: with no embedder, a read returns the most recent rows in the asked-for tiers. */
  embed?: Embedder;
  log?: (event: Record<string, unknown>) => void;
}

const MEMORY_COLUMNS = "id, content, tier, source, scope, confirmed, created_at";

function vectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

/** The stable key for a piece of work: what finishing it means, normalised, hashed short. */
export async function stableItemId(outcome: string): Promise<string> {
  const normal = String(outcome ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 400);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normal));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `i${hex.slice(0, 15)}`;
}

function rowToRecord(row: Record<string, unknown>): MemoryRecord {
  const tier = String(row.tier ?? "episode");
  return {
    tier: (["episode", "fact", "preference", "candidate"].includes(tier) ? tier : "episode") as Exclude<MemoryTier, "chatter">,
    text: String(row.content ?? ""),
    source: String(row.source ?? "unknown"),
    at: String(row.created_at ?? ""),
    scope: row.scope ? String(row.scope) : undefined,
    confirmed: row.confirmed !== false,
  };
}

export function supabaseMemoryPort(input: StoreInput): MemoryPort {
  return {
    async read(query) {
      const tiers = query.tiers.filter((tier) => tier !== "chatter");
      const limit = Math.min(Math.max(query.limit ?? 5, 1), 20);
      const wanted = tiers.length ? tiers : ["fact", "preference", "episode", "candidate"];

      const embedding = input.embed ? await input.embed(query.text) : null;
      if (embedding && embedding.length === 1536) {
        const { data, error } = await input.supabase.rpc("get_relevant_memories_tiered", {
          p_user_id: input.userId,
          query_embedding: vectorLiteral(embedding),
          p_tiers: wanted,
          match_count: limit,
        });
        if (error) {
          input.log?.({ memory: "read_failed", error: String(error.message ?? error).slice(0, 200) });
          return [];
        }
        return (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => rowToRecord(row));
      }

      // No embedding provider: recency inside the tiers the caller asked for, which is worse at
      // recall and never invents a match.
      const { data, error } = await input.supabase
        .from("agent_memories")
        .select(MEMORY_COLUMNS)
        .eq("user_id", input.userId)
        .in("tier", wanted)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) {
        input.log?.({ memory: "read_failed", error: String(error.message ?? error).slice(0, 200) });
        return [];
      }
      return (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => rowToRecord(row));
    },

    async write(record) {
      if (!record.source) {
        input.log?.({ memory: "write_refused", why: "no_source" });
        return;
      }
      // A candidate that comes back is a fact: he said it twice, or the agent inferred it twice.
      let tier = record.tier;
      let confirmed = record.confirmed ?? true;
      if (record.tier === "candidate") {
        const { data } = await input.supabase
          .from("agent_memories")
          .select("id")
          .eq("user_id", input.userId)
          .eq("tier", "candidate")
          .eq("content", record.text)
          .limit(1);
        const existing = Array.isArray(data) && data.length > 0 ? String(data[0].id ?? "") : "";
        if (existing) {
          // Promoted in place: one line about him, not two rows that disagree.
          const { error } = await input.supabase
            .from("agent_memories")
            .update({ tier: "fact", confirmed: true, source: record.source })
            .eq("id", existing);
          if (error) input.log?.({ memory: "promote_failed", error: String(error.message ?? error).slice(0, 200) });
          return;
        }
      }

      const row: Record<string, unknown> = {
        user_id: input.userId,
        content: record.text,
        tier,
        source: record.source,
        scope: record.scope ?? null,
        confirmed,
      };
      const embedding = input.embed ? await input.embed(record.text) : null;
      if (embedding && embedding.length === 1536) row.embedding = vectorLiteral(embedding);

      const { error } = await input.supabase.from("agent_memories").insert(row);
      if (error) input.log?.({ memory: "write_failed", error: String(error.message ?? error).slice(0, 200) });
    },
  };
}

export function supabaseTaskStatePort(input: StoreInput): TaskStatePort {
  return {
    async read() {
      const { data, error } = await input.supabase
        .from("agent_task_state")
        .select("item_id, outcome, state, evidence, waiting_for, due_at, turn_at")
        .eq("user_id", input.userId)
        .order("updated_at", { ascending: false })
        .limit(40);
      if (error) {
        input.log?.({ task_state: "read_failed", error: String(error.message ?? error).slice(0, 200) });
        return [];
      }
      return (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => ({
        id: String(row.item_id ?? ""),
        outcome: String(row.outcome ?? ""),
        state: (["done", "open", "waiting_on_user", "failed"].includes(String(row.state))
          ? String(row.state)
          : "open") as StateItem["state"],
        evidence: row.evidence ? String(row.evidence) : undefined,
        waitingFor: row.waiting_for ? String(row.waiting_for) : undefined,
        dueAt: row.due_at ? String(row.due_at) : undefined,
        at: row.turn_at ? String(row.turn_at) : undefined,
      }));
    },

    async write(_userId, items) {
      if (items.length === 0) return;
      const rows: Array<Record<string, unknown>> = [];
      for (const item of items) {
        const id = /^i[a-f0-9]{15}$/.test(item.id) ? item.id : await stableItemId(item.outcome);
        rows.push({
          user_id: input.userId,
          item_id: id,
          outcome: item.outcome.slice(0, 400),
          state: item.state,
          evidence: item.evidence ?? null,
          waiting_for: item.waitingFor ?? null,
          due_at: item.dueAt ?? null,
          turn_at: item.at ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      const { error } = await input.supabase
        .from("agent_task_state")
        .upsert(rows, { onConflict: "user_id,item_id" });
      if (error) input.log?.({ task_state: "write_failed", error: String(error.message ?? error).slice(0, 200) });
    },
  };
}

/** The items a reminder wake should carry: due, unfinished, soonest first. */
export async function dueStateItems(input: StoreInput, nowIso: string): Promise<StateItem[]> {
  const { data, error } = await input.supabase.rpc("agent_due_task_state", {
    p_user_id: input.userId,
    p_now: nowIso,
  });
  if (error) {
    input.log?.({ task_state: "due_failed", error: String(error.message ?? error).slice(0, 200) });
    return [];
  }
  return (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => ({
    id: String(row.item_id ?? ""),
    outcome: String(row.outcome ?? ""),
    state: String(row.state) === "waiting_on_user" ? "waiting_on_user" as const : "open" as const,
    dueAt: row.due_at ? String(row.due_at) : undefined,
    waitingFor: row.waiting_for ? String(row.waiting_for) : undefined,
  }));
}
