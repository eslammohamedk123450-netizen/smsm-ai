// Research: a live search, the pages behind it, and an Arabic answer with its sources.
// Studio's research pipeline (deep-search + research + niche-research) is much larger and built
// around its own job tables; the part that survives without them is the search-and-cite core.
import { str, fail, type SkillSpec } from "../types.ts";
import { readPage, safeHttpUrl, tavilySearch } from "../lib/web.ts";
import { SERVICE_SLOTS, resolveServiceKey } from "../../../_shared/service_keys.ts";

export const RESEARCH_SKILLS: SkillSpec[] = [
  {
    id: "research.deep_search",
    title: "بحث معمّق بمصادر",
    family: "research",
    description:
      "يبحث في الويب عن سؤال أو موضوع، يقرأ أهم الصفحات، ويجيب بالعربية مع ذكر المصادر بروابطها. استخدمها عندما يطلب المستخدم بحثاً أو معلومات حديثة موثقة.",
    runner: "llm",
    effect: "read",
    props: {
      query: str("السؤال أو الموضوع المطلوب بحثه"),
      pages: { type: "integer", description: "عدد الصفحات التي تُقرأ (1 إلى 5، الافتراضي 3)" },
    },
    required: ["query"],
    priceKey: "deep_search",
    source: "supabase/functions/deep-search/index.ts + research/index.ts",
    status: "ported_needs_key",
    needs: ["TAVILY_API_KEY in the function secrets"],
    notes: "Search + page reading + cited synthesis only. Studio's research function also built a Word/PDF report through a staged job; that staging is not ported (use document.word on the answer).",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const query = String(input.query ?? "").trim();
      if (query.length < 4) return fail("لا يوجد سؤال للبحث عنه.", "no_query");
      let hits: Array<{ title: string; url: string; content: string }> = [];
      try {
        const searchKey = await resolveServiceKey(ctx.supabase, ctx.userId, SERVICE_SLOTS.search);
        hits = await tavilySearch(query, 6, searchKey?.key);
      } catch (error) {
        return fail("البحث الحي غير متاح الآن (مفتاح البحث غير مضبوط). لم أخترع مصادر.", "search_unavailable");
      }
      if (hits.length === 0) return fail("لم أجد نتائج لهذا السؤال.", "no_results");
      const wanted = Math.min(5, Math.max(1, Number(input.pages) || 3));
      const pages: Array<{ url: string; title: string; text: string }> = [];
      const crawlKey = await resolveServiceKey(ctx.supabase, ctx.userId, SERVICE_SLOTS.crawl);
      for (const hit of hits.slice(0, wanted)) {
        const url = safeHttpUrl(hit.url);
        if (!url) continue;
        try {
          const page = await readPage(url, crawlKey?.key);
          if (page.text.length > 200) pages.push({ url: url.toString(), title: hit.title || page.title, text: page.text.slice(0, 6000) });
        } catch {
          pages.push({ url: url.toString(), title: hit.title, text: hit.content.slice(0, 2000) });
        }
      }
      const sources = (pages.length ? pages : hits.map((h) => ({ url: h.url, title: h.title, text: h.content }))).slice(0, 5);
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت باحث يعطي إجابة عربية موثقة. اكتب: الجواب في 3 إلى 6 فقرات قصيرة أو نقاط، ثم «المصادر:» بروابط الصفحات التي استخدمتها فقط. " +
              "لا تذكر معلومة ليست في الصفحات، وإن اختلفت المصادر فاذكر الاختلاف. لا تخمّن.",
          },
          {
            role: "user",
            content: `السؤال: ${query}\n\n${sources
              .map((s, i) => `[${i + 1}] ${s.title}\n${s.url}\n${s.text}`)
              .join("\n\n")}`,
          },
        ],
        maxTokens: 1600,
        temperature: 0.1,
      });
      return { ok: true, text: answer, data: { sources: sources.map((s) => s.url) } };
    },
  },
];
