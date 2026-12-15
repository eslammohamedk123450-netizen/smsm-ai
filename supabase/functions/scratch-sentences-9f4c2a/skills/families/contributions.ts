// ساهم في التغذية، من الشات.
//
// A contribution is a link the person pasted: a GitHub repo, a folder, or one skill
// file. The product reads the playbook inside it, drafts a skill, and proves it with
// a test before the skill is used. `skill_contributions` is the record he reads: the
// link, what was found, and what the proof decided.
//
// Two of them read, and one submits. The submit was absent while
// `functions/v1/contributions` answered 404; it answers now (a POST without a token is 401, not 404),
// so the write belongs here beside them, through the same card every other write goes through. The
// skill does none of the function's work: it carries the person's own token, posts the link, and
// reports the sentence the function returned - the reading, the host allow-list, the 256 KB cap, the
// hash and the duplicate check all stay in the one place that already has them.
//
// `suly_contributions_mine()` reads `auth.uid()`, and the router holds the service
// role rather than the person's token, so this family reads the rows directly with
// the owner filter on every query. That is the same scope the function applies.
import { fail, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";

export const CONTRIBUTIONS_FAMILY = "contributions";

interface TableClient {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  from: (table: string) => any;
}

interface ContributionRow {
  id?: string;
  name?: string | null;
  description?: string | null;
  when_to_use?: string | null;
  source_kind?: string | null;
  source_url?: string | null;
  source_path?: string | null;
  state?: string | null;
  refusal_detail?: string | null;
  visibility?: string | null;
  contributor?: string | null;
  created_at?: string | null;
}

const STATE_WORDS: Record<string, string> = {
  drafted: "مسودة اتقرت ولسه ما اتجرّبتش",
  proven: "اتجرّبت ونجحت",
  failed: "اختبارها فشل",
};

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function when(iso: unknown): string {
  const text = clean(iso);
  if (!text) return "";
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) return text.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", timeZone: "Africa/Cairo" }).format(at);
  } catch {
    return text.slice(0, 10);
  }
}

function sourceOf(row: ContributionRow): string {
  const url = clean(row.source_url);
  const path = clean(row.source_path);
  if (url && path) return `${url} · ${path}`;
  return url || path;
}

/** His own contributions, with the state the proof decided. */
export function contributionsMineText(rows: ContributionRow[]): string {
  if (rows.length === 0) {
    return "مفيش مساهمات عنده لحد دلوقتي. لما يبعت لينك من صفحة «ساهم في التغذية»، السطر بيظهر هنا بحالته.";
  }
  const lines = rows.slice(0, 20).map((row, index) => {
    const state = STATE_WORDS[clean(row.state)] ?? (clean(row.state) || "مسودة");
    const source = sourceOf(row);
    const at = when(row.created_at);
    const detail = clean(row.state) === "failed" && clean(row.refusal_detail)
      ? `\n   السبب: ${clean(row.refusal_detail).slice(0, 200)}`
      : "";
    return `${index + 1}. ${clean(row.name) || "مساهمة"} — ${state}${at ? ` · ${at}` : ""}${source ? `\n   ${source}` : ""}${detail}`;
  });
  return [`مساهماته (${rows.length}):`, ...lines].join("\n");
}

/** Everyone's proven contributions: the only rows the community list ever carries. */
export function contributionsCommunityText(rows: ContributionRow[]): string {
  if (rows.length === 0) return "مفيش مساهمات من الناس اتنشرت لسه.";
  const lines = rows.slice(0, 20).map((row, index) => {
    const who = clean(row.contributor) || "حد من سولينا";
    const description = clean(row.description);
    return `${index + 1}. ${clean(row.name) || "مهارة"} — ${who}${description ? `\n   ${description.slice(0, 200)}` : ""}`;
  });
  return [`مساهمات الناس اللي نجحت (${rows.length}):`, ...lines].join("\n");
}

export const CONTRIBUTION_SKILLS: SkillSpec[] = [
  {
    id: "contributions.mine",
    title: "مساهماتي وحالتها",
    family: CONTRIBUTIONS_FAMILY,
    description:
      "اعرض مساهمات المستخدم في تغذية الوكيل: اللينك اللي بعته، واسم المهارة اللي اتقرت منه، وهل اختبارها نجح ولا فشل وليه. استخدمها لما يسأل «مساهماتي إيه» أو «اللينك اللي بعته عمل إيه».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213060000_skill_contributions.sql",
    status: "native",
    needs: ["skill contributions migration applied"],
    run: async (_input, ctx): Promise<SkillResult> => {
      const client = ctx.supabase as TableClient;
      const { data, error } = await client
        .from("skill_contributions")
        .select("id,name,description,when_to_use,source_kind,source_url,source_path,state,refusal_detail,visibility,created_at")
        .eq("user_id", ctx.userId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return fail("مقدرتش أقرأ مساهماته دلوقتي. جرّب تاني بعد شوية.", "contributions_unavailable");
      const rows = (Array.isArray(data) ? data : []) as ContributionRow[];
      return { ok: true, text: contributionsMineText(rows), data: { contributions: rows } };
    },
  },
  {
    id: "contributions.community",
    title: "مساهمات الناس",
    family: CONTRIBUTIONS_FAMILY,
    description:
      "اعرض المساهمات اللي نجحت عند الناس التانيين واتنشرت للمجتمع، من غير أي بيانات خاصة. استخدمها لما يسأل «الناس ساهمت بإيه» أو «إيه المهارات الجديدة».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213060000_skill_contributions.sql",
    status: "native",
    needs: ["skill contributions migration applied"],
    run: async (_input, ctx): Promise<SkillResult> => {
      const { data, error } = await (ctx.supabase as TableClient).rpc("suly_contributions_community");
      if (error) return fail("مقدرتش أقرأ مساهمات الناس دلوقتي. جرّب تاني بعد شوية.", "contributions_unavailable");
      const rows = (Array.isArray(data) ? data : []) as ContributionRow[];
      return { ok: true, text: contributionsCommunityText(rows), data: { contributions: rows } };
    },
  },
  {
    id: "contributions.add",
    title: "ساهم بلينك",
    family: CONTRIBUTIONS_FAMILY,
    description:
      "ابعت لينك GitHub فيه مهارة كتبها المستخدم لدالة المساهمات، فتقراه وتحفظه مسودة وترجّع اسم المهارة وحجم الملف. استخدمها لما يبعت لينك ويقول «ساهم بيه» أو «ضيف ده» أو «خد اللينك ده».",
    runner: "llm",
    effect: "write",
    tier: "approve",
    requiresApproval: true,
    props: {
      link: { type: "string", description: "اللينك زي ما المستخدم بعته بالظبط، من غير أي تعديل ولا اختصار" },
    },
    required: ["link"],
    source: "native: supabase/functions/contributions/index.ts",
    status: "native",
    needs: ["functions/v1/contributions deployed and answering 401 without a token"],
    run: async (input, ctx): Promise<SkillResult> => {
      const link = clean(input.link);
      if (!link) return fail("مش شايف لينك في رسالتك. ابعته وأنا أقراه.", "missing_link");
      // The function authenticates the person, not the platform: the row it writes is stamped with
      // whoever the token belongs to. A skill holding the service role cannot stand in for him, so
      // without his own token this refuses rather than writing as somebody else.
      const token = String(ctx.userJwt ?? "").trim();
      if (!token) {
        return fail("الجلسة مش معايا دلوقتي، فمش هبعت حاجة باسمك. اعمل تسجيل دخول تاني وجرّب.", "no_session");
      }
      const base = String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
      if (!base) return fail("مش قادر أوصل لدالة المساهمات دلوقتي. جرّب تاني بعد شوية.", "not_configured");
      const anon = String(Deno.env.get("SUPABASE_ANON_KEY") ?? "");
      const doFetch = ctx.httpFetch ?? fetch;
      let response: Response;
      try {
        response = await doFetch(`${base}/functions/v1/contributions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            ...(anon ? { "apikey": anon } : {}),
          },
          body: JSON.stringify({ action: "draft", link }),
        });
      } catch {
        return fail("مش قادر أوصل لدالة المساهمات دلوقتي. جرّب تاني بعد شوية.", "unreachable");
      }
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      const refusal = (body.refusal ?? null) as { code?: string; message?: string; candidates?: unknown } | null;
      if (body.ok !== true) {
        const message = clean(refusal?.message) || "مش قادر أحفظ المساهمة دلوقتي. جرّب تاني بعد شوية.";
        const candidates = Array.isArray(refusal?.candidates)
          ? (refusal?.candidates as Array<Record<string, unknown>>)
          : [];
        if (candidates.length > 0) {
          // A repo or a folder is a listing, not a contribution: he picks the file, and nothing is
          // stored until he does. The list is the function's own, not one this skill invented.
          const lines = candidates.slice(0, 10).map((entry, index) => `${index + 1}. ${clean(entry.path ?? entry.name)}`);
          return { ok: true, text: `${message}\n${lines.join("\n")}`, data: { needs_file: true, candidates } };
        }
        return fail(message, clean(refusal?.code) || "contribution_refused");
      }
      const contribution = (body.contribution ?? {}) as Record<string, unknown>;
      const message = clean(body.message) || `اتحفظت مسودة «${clean(contribution.name)}».`;
      return {
        ok: true,
        text: message,
        data: { contribution, state: clean(body.state) || "drafted" },
      };
    },
  },
];
