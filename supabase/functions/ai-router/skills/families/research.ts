// Research: a live search, the pages behind it, and an Arabic answer with its sources.
// Studio's research pipeline (deep-search + research + niche-research) is much larger and built
// around its own job tables; the part that survives without them is the search-and-cite core.
//
// Two rules hold this family together, and both are checked in code rather than asked for in a
// prompt: the answer carries at least two links, and every link is a page that was actually opened
// in this run. A link nobody opened is a link nobody can click, and a source nobody read is a source
// nobody checked.
import { str, fail, type SkillSpec } from "../types.ts";
import { readPage, safeHttpUrl, searchWeb } from "../lib/web.ts";
import { SERVICE_SLOTS, resolveServiceKey, serviceKeyChain } from "../../../_shared/service_keys.ts";
import { isolateDistributor, withDistributedKey } from "../../../_shared/request_distributor.ts";

/**
 * Why a search failed, in the words the person reads. Three different things, three different
 * sentences, and each one ends with the next step: no key to use, the key was refused, or the
 * service could not be reached. None of them names the search service: which vendor answers the
 * search is our business, not something the person can act on. Nothing from the service's reply
 * body is echoed.
 */
export function describeSearchFailure(error: unknown): { words: string; code: string } {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (
    message === "tavily_key_missing" || message === "exa_key_missing" ||
    message === "search_key_missing" || message === "no_key_available"
  ) {
    return {
      code: "provider_key_missing",
      words: "البحث المعمّق مش متظبّط: مفيش مفتاح لخدمة البحث عندي. ضيف المفتاح من صفحة المفاتيح وأنا أبحث فوراً. ما بحثتش ولا اخترعت مصادر.",
    };
  }
  const http = /^(?:tavily|exa)_http_(\d{3})$/.exec(message);
  if (http) {
    const status = Number(http[1]);
    if (status === 401 || status === 403) {
      return { code: "provider_refused", words: "خدمة البحث رفضت المفتاح: المفتاح غلط أو منتهي أو متوقف. حدّثه من صفحة المفاتيح وأنا أعيد البحث. ما بحثتش ولا اخترعت مصادر." };
    }
    if (status === 429) {
      return { code: "provider_refused", words: "خدمة البحث رفضت الطلب لأن الحد المسموح للمفتاح خلص. جرّب بعد شوية أو استخدم مفتاح تاني. ما اخترعتش مصادر." };
    }
    return { code: "provider_refused", words: "خدمة البحث ردت بخطأ ومرجّعتش نتائج. ما اخترعتش مصادر." };
  }
  return {
    code: "provider_unreachable",
    words: "مقدرتش أوصل لخدمة البحث (الاتصال فشل أو خلص وقته). المفتاح على حد علمي سليم، وما اخترعتش مصادر.",
  };
}

const CITATION = /\[(\d{1,2})\]/gu;

/** Every link the model wrote is removed: the only links in the answer are pages we opened. */
export function stripLinks(text: string): string {
  return String(text ?? "")
    .replace(/!?\[([^\]]*)\]\(\s*https?:\/\/[^)\s]*\s*\)/giu, "$1")
    .replace(/https?:\/\/\S+/giu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/ *\n */gu, "\n")
    .trim();
}

/** The sources block: one clickable line per page that was opened and cited, numbered to match. */
export function sourcesBlock(pages: Array<{ title: string; url: string; index: number }>): string {
  const lines = pages.map((page) => `${page.index}. [${page.title || page.url}](${page.url})`);
  return `المصادر:\n${lines.join("\n")}`;
}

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
        // The search keys are ranked by how far each account is from its own published ceiling, so a
        // busy minute spreads over Tavily and Exa instead of landing on whichever came first.
        const chain = await serviceKeyChain(ctx.supabase, ctx.userId, SERVICE_SLOTS.search);
        hits = await withDistributedKey({
          chain,
          distributor: isolateDistributor,
          // Eight, not six. Owner's ruling, 21 Dec: the price path sees only the rows the policy keeps, and on
          // «الدولار بكام النهاردة؟» one row survived out of six - a single JS shell - while the same question
          // two versions earlier kept two readable pages and answered. The fix is more candidates, not a list
          // of accepted sources: what decides a source is whether its page opens and carries the number.
          run: (resolved) => searchWeb({ query, maxResults: 8, key: resolved.key, service: resolved.service }),
        });
      } catch (error) {
        const failure = describeSearchFailure(error);
        return fail(failure.words, failure.code);
      }
      if (hits.length === 0) return fail("لم أجد نتائج لهذا السؤال.", "no_results");
      const wanted = Math.min(5, Math.max(1, Number(input.pages) || 3));
      const crawlChain = await serviceKeyChain(ctx.supabase, ctx.userId, SERVICE_SLOTS.crawl);
      const crawlKey = await isolateDistributor.pick(crawlChain);
      // Only a page that opened is a source. A search result's snippet is not the page, so it is
      // never cited as one: citing it would be a link the person clicks and finds nothing behind.
      const pages: Array<{ url: string; title: string; text: string }> = [];
      for (const hit of hits.slice(0, wanted)) {
        const url = safeHttpUrl(hit.url);
        if (!url) continue;
        try {
          const page = await readPage(url, crawlKey?.key, ctx.httpFetch ?? fetch);
          if (page.text.length > 200) pages.push({ url: url.toString(), title: hit.title || page.title, text: page.text.slice(0, 6000) });
        } catch {
          // Unreadable page: skipped, not cited.
        }
      }
      if (pages.length < 2) {
        return fail(
          "المصادر اللي قدرت أفتحها أقل من اتنين، ومش هأبني إجابة موثقة على مصدر واحد أو على ملخصات نتائج من غير ما أفتح الصفحات. اسألني سؤال أضيق وأنا أفتح صفحات تانية. ما اخترعتش مصادر.",
          "sources_unreadable",
        );
      }
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت باحث يعطي إجابة عربية موثقة. اكتب الجواب في 3 إلى 6 فقرات قصيرة أو نقاط. " +
              "كل معلومة لازم يكون جنبها رقم المصدر اللي جت منه بالشكل [1] أو [2] أو [3]. " +
              "لا تكتب أي رابط بنفسك: الروابط بتتضاف من عندي من الصفحات اللي قريتها. " +
              "لا تذكر معلومة ليست في الصفحات، وإن اختلفت المصادر فاذكر الاختلاف. لا تخمّن.",
          },
          {
            role: "user",
            content: `السؤال: ${query}\n\n${pages
              .map((page, index) => `[${index + 1}] ${page.title}\n${page.url}\n${page.text}`)
              .join("\n\n")}`,
          },
        ],
        maxTokens: 1600,
        temperature: 0.1,
      });
      const cited = new Set<number>();
      for (const match of String(answer ?? "").matchAll(CITATION)) cited.add(Number(match[1]));
      const invented = [...cited].filter((index) => index < 1 || index > pages.length);
      if (invented.length > 0) {
        return fail(
          "الإجابة استندت لمصدر مش من الصفحات اللي قريتها، فمش هأقدمها. جرّب تسأل سؤال أضيق وأنا أعيد البحث. ما اخترعتش مصادر.",
          "answer_cited_unread_source",
        );
      }
      const used = pages.map((page, index) => ({ url: page.url, title: page.title, index: index + 1 })).filter((page) => cited.has(page.index));
      if (used.length < 2) {
        return fail(
          "الإجابة اللي اتكتبت ما استندتش لاتنين من الصفحات اللي قريتها، فمش هأقدمها على إنها موثقة بمصدرين. جرّب تسأل سؤال أضيق وأنا أعيد البحث.",
          "answer_not_sourced",
        );
      }
      const body = stripLinks(String(answer ?? ""));
      return { ok: true, text: `${body}\n\n${sourcesBlock(used)}`, data: { sources: used.map((page) => page.url) } };
    },
  },
];
