// Contributions, proven against a stub database.
//
// What matters here: the list he reads is his own rows, a failure names the reason the
// proof gave, and the community list carries nothing private. The write side is absent
// on purpose - `functions/v1/contributions` is not deployed on this project, so there is
// nothing for a chat skill to submit to - and the last test holds that line: if a write
// is ever added here, it has to arrive with a card and a backend that answers.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { CONTRIBUTION_SKILLS, contributionsCommunityText, contributionsMineText } from "../families/contributions.ts";
import type { SkillContext } from "../types.ts";

const userId = "00000000-0000-4000-8000-000000000001";

interface Query {
  table: string;
  filters: Array<[string, unknown]>;
  order?: [string, { ascending: boolean }];
  limit?: number;
}

function stubClient(rows: unknown[] | (() => unknown)) {
  const queries: Query[] = [];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const resolveRows = () => (typeof rows === "function" ? rows() : rows);
  const client = {
    from(table: string) {
      const query: Query = { table, filters: [] };
      queries.push(query);
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          query.filters.push([column, value]);
          return chain;
        },
        order: (column: string, options: { ascending: boolean }) => {
          query.order = [column, options];
          return chain;
        },
        limit: (value: number) => {
          query.limit = value;
          return Promise.resolve({ data: resolveRows(), error: null });
        },
      };
      return chain;
    },
    rpc: (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args: args ?? {} });
      try {
        return Promise.resolve({ data: resolveRows(), error: null });
      } catch (error) {
        return Promise.resolve({ data: null, error: { message: (error as Error).message } });
      }
    },
  };
  return { client, queries, calls };
}

function ctxFor(client: unknown): SkillContext {
  return { supabase: client as never, userId };
}

const MINE = [
  {
    id: "c1",
    name: "تلخيص عقد",
    description: "يقرأ عقد ويطلع أهم البنود",
    source_kind: "file",
    source_url: "https://github.com/example/skills",
    source_path: "contracts/summarise.md",
    state: "proven",
    refusal_detail: null,
    created_at: "2026-12-13T20:00:00Z",
  },
  {
    id: "c2",
    name: "مراجعة فاتورة",
    description: "يقرأ فاتورة ويتأكد من الإجمالي",
    source_kind: "repo",
    source_url: "https://github.com/example/invoices",
    source_path: "",
    state: "failed",
    refusal_detail: "الملف مفيهوش خطوات قابلة للتنفيذ",
    created_at: "2026-12-12T09:00:00Z",
  },
];

Deno.test("contributions.mine: reads his own rows with the owner filter on the query", async () => {
  const { client, queries } = stubClient(MINE);
  const result = await runSkill("contributions.mine", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(queries[0].table, "skill_contributions");
  assert.deepEqual(queries[0].filters, [["user_id", userId]], "the read is scoped to his own rows");
  assert.equal(queries[0].limit, 50);
  assert.match(result.text, /مساهماته \(2\)/);
  assert.match(result.text, /تلخيص عقد — اتجرّبت ونجحت/);
});

Deno.test("contributions.mine: a failed proof carries the reason the proof gave", async () => {
  const { client } = stubClient(MINE);
  const result = await runSkill("contributions.mine", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.match(result.text, /مراجعة فاتورة — اختبارها فشل/);
  assert.match(result.text, /السبب: الملف مفيهوش خطوات قابلة للتنفيذ/);
});

Deno.test("contributions.mine: no contributions yet is one line that says where they come from", async () => {
  const { client } = stubClient([]);
  const result = await runSkill("contributions.mine", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /مفيش مساهمات عنده لحد دلوقتي/);
  assert.match(result.text, /ساهم في التغذية/);
});

Deno.test("contributions.community: shows the proven ones with their contributor and nothing private", async () => {
  const { client, calls } = stubClient([
    { id: "k1", name: "تلخيص محضر", description: "يطلع القرارات من محضر", contributor: "مريم", source_url: "https://github.com/example/minutes" },
  ]);
  const result = await runSkill("contributions.community", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(calls[0].name, "suly_contributions_community");
  assert.match(result.text, /تلخيص محضر — مريم/);
  assert.doesNotMatch(result.text, /@/, "no address or user id is printed");
});

Deno.test("contributions.community: an unreadable list is a refusal, never an empty success", async () => {
  const { client } = stubClient(() => {
    throw new Error("boom");
  });
  const result = await runSkill("contributions.community", {}, ctxFor(client));
  assert.equal(result.ok, false);
  assert.equal(result.refused, "contributions_unavailable");
});

Deno.test("contributions.mine: the family is two reads, and a write waits for a backend that answers", () => {
  assert.equal(CONTRIBUTION_SKILLS.length, 2);
  for (const skill of CONTRIBUTION_SKILLS) {
    assert.equal(skill.effect, "read", `${skill.id} must not write`);
    assert.equal(skill.requiresApproval, undefined);
  }
  assert.equal(contributionsMineText([]).includes("مفيش مساهمات"), true);
  assert.equal(contributionsCommunityText([]), "مفيش مساهمات من الناس اتنشرت لسه.");
});
