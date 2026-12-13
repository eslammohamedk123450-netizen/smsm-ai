// Where a contribution lives while it is a draft, and what "live" means.
//
// The row is the record a person reads: the source link, what was found, the proof, and the state.
// `proven` is the only state that also carries an active learned skill, and the learned skill is
// written by the proof, not by the page.
import type { ContributionRow, ContributionState, Proof } from "./types.ts";

export interface ContributionStore {
  save(row: ContributionRow): Promise<void>;
  get(id: string, userId: string): Promise<ContributionRow | null>;
  setState(id: string, state: ContributionState, patch: { proof?: Proof; learnedSkillId?: string; refusalCode?: string; refusalDetail?: string }): Promise<void>;
  listMine(userId: string): Promise<ContributionRow[]>;
  listCommunity(): Promise<ContributionRow[]>;
  discard(id: string, userId: string): Promise<void>;
}

export function memoryContributionStore(seed: ContributionRow[] = []): ContributionStore & { rows: Map<string, ContributionRow> } {
  const rows = new Map(seed.map((row) => [row.id, row]));
  return {
    rows,
    save: (row) => {
      rows.set(row.id, { ...row });
      return Promise.resolve();
    },
    get: (id, userId) => {
      const row = rows.get(id);
      return Promise.resolve(row && row.user_id === userId ? { ...row } : null);
    },
    setState: (id, state, patch) => {
      const row = rows.get(id);
      if (!row) return Promise.resolve();
      row.state = state;
      row.updated_at = new Date().toISOString();
      if (patch.proof) row.proof = patch.proof;
      if (patch.learnedSkillId) row.learned_skill_id = patch.learnedSkillId;
      if (patch.refusalCode) row.refusal_code = patch.refusalCode;
      if (patch.refusalDetail) row.refusal_detail = patch.refusalDetail;
      return Promise.resolve();
    },
    listMine: (userId) => Promise.resolve([...rows.values()].filter((row) => row.user_id === userId)),
    listCommunity: () => Promise.resolve([...rows.values()].filter((row) => row.state === "proven" && row.visibility === "community")),
    discard: (id, userId) => {
      const row = rows.get(id);
      if (row && row.user_id === userId) rows.delete(id);
      return Promise.resolve();
    },
  };
}

type Filter = { column: string; value: unknown };

/**
 * The slice of a Supabase client that `searchLearnedSkills` and the proof use, in memory.
 *
 * The proof runs the real retrieval function against this, so what it asserts is the behaviour the
 * router has, not a second implementation of it written for the test.
 */
export function memorySupabase(table: string, rows: Array<Record<string, unknown>>) {
  return {
    from(requested: string) {
      if (requested !== table) throw new Error(`unexpected table ${requested}`);
      return new Query(rows);
    },
  };
}

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filters: Filter[] = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private take: number | null = null;
  constructor(private readonly rows: Array<Record<string, unknown>>) {}

  select(): this {
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push({ column, value });
    return this;
  }
  order(column: string, options?: { ascending?: boolean }): this {
    this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number): this {
    this.take = count;
    return this;
  }
  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    let data = this.rows.filter((row) => this.filters.every((filter) => row[filter.column] === filter.value));
    if (this.orderBy) {
      const { column, ascending } = this.orderBy;
      data = [...data].sort((a, b) => {
        const left = String(a[column] ?? "");
        const right = String(b[column] ?? "");
        return ascending ? left.localeCompare(right) : right.localeCompare(left);
      });
    }
    if (this.take !== null) data = data.slice(0, this.take);
    return Promise.resolve({ data: data.map((row) => ({ ...row })), error: null }).then(onfulfilled, onrejected);
  }
}
