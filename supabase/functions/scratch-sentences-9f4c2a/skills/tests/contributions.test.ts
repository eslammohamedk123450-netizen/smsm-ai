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

Deno.test("contributions.mine and contributions.community and contributions.add: the family is two reads and one carded write, now that the backend answers", () => {
  // The family was reads-only while `functions/v1/contributions` answered 404. It answers 401 without
  // a token now, so the submit exists - and it is a write, which is what makes the router stop at the
  // card before anything is sent.
  assert.equal(CONTRIBUTION_SKILLS.length, 3);
  const [mine, community, add] = CONTRIBUTION_SKILLS;
  assert.equal(mine.effect, "read");
  assert.equal(community.effect, "read");
  assert.equal(add.id, "contributions.add");
  assert.equal(add.effect, "write", "submitting a link changes a table, so it is a write");
  assert.deepEqual(add.required, ["link"]);
  assert.equal(contributionsMineText([]).includes("مفيش مساهمات"), true);
  assert.equal(contributionsCommunityText([]), "مفيش مساهمات من الناس اتنشرت لسه.");
});

Deno.test("contributions.add: posts his own token and the link, and reports the function's sentence", async () => {
  Deno.env.set("SUPABASE_URL", "https://project.supabase.co");
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const ctx = {
    supabase: stubClient([]),
    userId,
    userJwt: "his-own-token",
    httpFetch: async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({
        ok: true,
        state: "drafted",
        message: "اتحفظت مسودة «مهارة الكاش» — 1,204 بايت اتقروا من الملف.",
        contribution: { id: "c1", name: "مهارة الكاش", state: "drafted" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  } as unknown as SkillContext;
  const result = await runSkill("contributions.add", { link: "https://github.com/smsm-ai/skills/blob/main/cache.md" }, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.text.includes("مهارة الكاش"), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url.endsWith("/functions/v1/contributions"), true);
  assert.equal(seen[0].init.method, "POST");
  const headers = seen[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer his-own-token", "the row is stamped with the person, so his token goes, not the service role");
  assert.deepEqual(JSON.parse(String(seen[0].init.body)), { action: "draft", link: "https://github.com/smsm-ai/skills/blob/main/cache.md" });
});

Deno.test("contributions.add: no token refuses instead of writing as somebody else", async () => {
  let called = false;
  const ctx = {
    supabase: stubClient([]),
    userId,
    httpFetch: async () => { called = true; return new Response("{}", { status: 200 }); },
  } as unknown as SkillContext;
  const result = await runSkill("contributions.add", { link: "https://github.com/smsm-ai/skills/blob/main/cache.md" }, ctx);
  assert.equal(result.ok, false);
  assert.equal(called, false, "nothing may be sent without the person's own token");
});

Deno.test("contributions.add: a repo is a listing, so it says which file to pick and stores nothing", async () => {
  Deno.env.set("SUPABASE_URL", "https://project.supabase.co");
  const ctx = {
    supabase: stubClient([]),
    userId,
    userJwt: "his-own-token",
    httpFetch: async () => new Response(JSON.stringify({
      ok: false,
      error: "pick_file",
      refusal: { code: "pick_file", message: "اللينك ده مستودع أو فولدر. اختار الملف اللي فيه المهارة:", candidates: [{ path: "skills/cache.md" }, { path: "skills/pdf.md" }] },
    }), { status: 400, headers: { "content-type": "application/json" } }),
  } as unknown as SkillContext;
  const result = await runSkill("contributions.add", { link: "https://github.com/smsm-ai/skills" }, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.text.includes("اختار الملف"), true);
  assert.equal(result.text.includes("skills/cache.md"), true);
  assert.equal(result.text.includes("skills/pdf.md"), true);
});
