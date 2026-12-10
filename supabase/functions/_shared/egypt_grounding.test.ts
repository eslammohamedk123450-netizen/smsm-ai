import {
  buildEgyptGrounding,
  detectEgyptIntent,
  geocodeEgyptPlace,
  governorateForPlace,
  normalizeEgyptianName,
  egyptPriceSearch,
} from "./egypt_grounding.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

// A fake fetch that answers like the two upstream services, so these tests do
// not depend on the network or on today's date.
function fakeFetch(routes: { nominatim?: unknown; aladhan?: unknown; tavily?: unknown; fail?: boolean }) {
  return async (input: string) => {
    if (routes.fail) throw new Error("network down");
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    if (input.includes("nominatim")) return json(routes.nominatim ?? []);
    if (input.includes("aladhan")) return json(routes.aladhan ?? {});
    if (input.includes("tavily")) return json(routes.tavily ?? { results: [] });
    return new Response("", { status: 404 });
  };
}

const NOMINATIM_MEET_GHAMR = [{
  display_name: "مدينه ميت غمر, الدقهلية, 35611, مصر",
  lat: "30.7169001",
  lon: "31.2577644",
}];

const ALADHAN_CAIRO = {
  data: {
    timings: { Fajr: "05:08", Sunrise: "06:35", Dhuhr: "11:47", Asr: "14:35", Maghrib: "16:54", Isha: "18:17" },
    meta: { timezone: "Africa/Cairo", method: { name: "Egyptian General Authority of Survey" } },
  },
};

Deno.test("places: the same name in different spellings resolves the same way", () => {
  assert(normalizeEgyptianName("أكتوبر") === normalizeEgyptianName("اكتوبر"), "alef spelling must not matter");
  assert(normalizeEgyptianName("المنصورة") === normalizeEgyptianName("المنصوره"), "ta-marbuta must not matter");
});

Deno.test("places: a town maps to its governorate with no network call", () => {
  assert(governorateForPlace("ميت غمر")?.governorate === "الدقهلية", "ميت غمر is in الدقهلية");
  assert(governorateForPlace("المحلة")?.governorate === "الغربية", "المحلة الكبرى is in الغربية");
  assert(governorateForPlace("التجمع الخامس")?.governorate === "القاهرة", "التجمع الخامس is القاهرة");
  assert(governorateForPlace("الشيخ زايد")?.governorate === "الجيزة", "الشيخ زايد is الجيزة");
  assert(governorateForPlace("مدينة نصر")?.governorate === "القاهرة", "مدينة نصر is القاهرة");
  assert(governorateForPlace("بمبمبمب") === null, "an unknown word must not be forced onto a governorate");
});

Deno.test("intent: prayer, price, place and ordinary talk are told apart", () => {
  const prayer = detectEgyptIntent("مواقيت الصلاة في ميت غمر النهاردة");
  assert(prayer?.kind === "prayer", "a prayer question must be grounded");
  assert(prayer.kind === "prayer" && prayer.place.includes("ميت غمر"), "the place must be carried, not guessed");

  const price = detectEgyptIntent("بكام كيلو اللحمة البلدى النهاردة؟");
  assert(price?.kind === "price", "a price question must be grounded");

  const place = detectEgyptIntent("ميت غمر تابعة لمحافظة إيه؟");
  assert(place?.kind === "place", "a place question must be grounded");

  assert(detectEgyptIntent("ازيك يا صاحبي، عامل ايه؟") === null, "ordinary talk must not trigger a lookup");
});

Deno.test("prayer times: the block carries the place, the method, the times and the source", async () => {
  const grounding = await buildEgyptGrounding({
    text: "مواقيت الصلاة في ميت غمر النهاردة",
    now: new Date("2026-12-09T12:00:00+02:00"),
    fetchImpl: fakeFetch({ nominatim: NOMINATIM_MEET_GHAMR, aladhan: ALADHAN_CAIRO }) as any,
  });
  assert(grounding, "grounding must be produced");
  assert(grounding!.kind === "prayer", "wrong kind");
  const block = grounding!.block;
  assert(block.includes("ميت غمر"), "the place must be named");
  assert(block.includes("الدقهلية"), "the governorate must come from the live display name");
  assert(block.includes("05:08") && block.includes("16:54"), "the times must be the source's times");
  assert(block.includes("Egyptian General Authority of Survey"), "the calculation method must be named");
  assert(block.includes("09-12-2026"), "the date must be the one asked for");
  assert(grounding!.sources.some((url) => url.includes("aladhan")), "the source URL must travel with the block");
});

Deno.test("prayer times: a failed lookup produces nothing rather than an invented time", async () => {
  const grounding = await buildEgyptGrounding({
    text: "مواقيت الصلاة في أسوان النهاردة",
    fetchImpl: fakeFetch({ fail: true }) as any,
  });
  assert(grounding === null, "no source, no block: the model must say it does not know");
});

Deno.test("prices: the block quotes Egyptian sources and never invents a number", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة البلدى النهاردة؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "بورصة لحوم مصر", url: "https://www.meatmasr.com/meat", content: "سعر كيلو اللحم البقري البلدي 420 جنيهًا اليوم." },
        ],
      },
    }) as any,
  });
  assert(grounding?.kind === "price", "a price block must be produced");
  assert(grounding!.block.includes("420"), "the source's number must be carried");
  assert(grounding!.block.includes("meatmasr.com"), "the source must be named in the block");
  assert(grounding!.sources.includes("https://www.meatmasr.com/meat"), "the URL must travel with the block");
});

Deno.test("prices: a video or a social post is never used as a price source", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة البلدى النهاردة؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "فيديو طبخ", url: "https://www.youtube.com/watch?v=abc", content: "اللحمة بـ 400 جنيه في الفيديو ده." },
          { title: "بوست فيسبوك", url: "https://www.facebook.com/somepage/posts/1", content: "اللحمة وصلت 500 جنيه." },
          { title: "بورصة لحوم مصر", url: "https://www.meatmasr.com/meat", content: "سعر كيلو اللحم البقري البلدي 420 جنيه اليوم." },
        ],
      },
    }) as any,
  });
  assert(grounding?.kind === "price", "a price block must still be produced from the real source");
  assert(!grounding!.block.includes("youtube.com"), "a cooking video is not a price source");
  assert(!grounding!.block.includes("facebook.com"), "a social post is not a price source");
  assert(!grounding!.block.includes("400"), "the video's number must not reach the model");
  assert(grounding!.block.includes("meatmasr.com"), "the market source must survive the filter");
  assert(grounding!.block.includes("جنيه"), "the block must tell the model how to say the amount");
});

Deno.test("prices: when every hit is a video or a social post there is no block", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة البلدى النهاردة؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "ريلز", url: "https://www.tiktok.com/@someone/video/1", content: "اللحمة بـ 450 جنيه." },
        ],
      },
    }) as any,
  });
  assert(grounding === null, "no real source, no block: the model must not invent a price");
});

Deno.test("prices: without a search key the answer has no number to quote", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة البلدى النهاردة؟",
    tavilyKey: "",
    fetchImpl: fakeFetch({}) as any,
  });
  assert(grounding === null, "no key, no block");
});

Deno.test("places: geocoding names the governorate from the live result", async () => {
  const place = await geocodeEgyptPlace("ميت غمر", fakeFetch({ nominatim: NOMINATIM_MEET_GHAMR }) as any);
  assert(place?.governorate === "الدقهلية", `expected الدقهلية, got ${place?.governorate}`);
  assert(place?.latitude === 30.7169001, "the coordinate must be the source's");
});

Deno.test("price block: a number in hand is stated, never deferred", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة النهاردة في مصر؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: { results: [{ title: "سعر كيلو اللحمة البلدي", content: "الكيلو البلدي بـ270 جنيه النهاردة", url: "https://darelhilal.com/News/2722140.aspx" }] },
    }),
  });
  assert(grounding?.kind === "price", "the price block must be built");
  const block = grounding!.block;
  assert(block.includes("ممنوع تعرض تدور عليه تاني"), "the no-defer rule is missing");
  assert(block.includes("ممنوع تقول إن الرقم مش معاك"), "the no-refusal rule is missing");
  assert(block.includes("ولو مفيش رقم خالص في المقتطفات"), "the honest fallback must stay");
  assert(block.includes("ومتقولش سعر من دماغك"), "the no-invention rule must stay");
});

Deno.test("price search: a snippet with no price in it is not evidence", async () => {
  const hits = await egyptPriceSearch("بكام كيلو اللحمة النهاردة؟", "test-key", fakeFetch({
    tavily: {
      results: [
        { title: "عروض اللحوم", content: "تصفح قسم اللحوم والدواجن في المتجر", url: "https://example.com/aisle" },
        { title: "سعر اللحمة اليوم", content: "الكيلو البلدي بـ270 جنيه النهاردة", url: "https://darelhilal.com/News/2722140.aspx" },
      ],
    },
  }));
  assert(hits.length === 1, `expected the priced hit only, got ${hits.length}`);
  assert(hits[0].url.includes("darelhilal"), "the priced page must survive");
});

Deno.test("price block: the snippet's own date travels with the number", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة النهاردة في مصر؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "سعر اللحوم اليوم", content: "شهدت الأسعار اليوم الأربعاء 29 أبريل 2026 سعر كيلو الكندوز 369 جنيهًا", url: "https://daralmaref.com/News/2505186.aspx" },
          { title: "سعر اللحمة البلدي", content: "استقر سعر الكيلو البلدي اليوم الأربعاء 18 ديسمبر 2024 عند 270 جنيهًا", url: "https://darelhilal.com/News/2722140.aspx" },
        ],
      },
    }),
  });
  assert(grounding?.kind === "price", "the price block must be built");
  const block = grounding!.block;
  assert(block.includes("29 أبريل 2026"), "the recent date must appear in the block");
  assert(block.includes("18 ديسمبر 2024"), "the old date must appear too, not be hidden");
  assert(block.includes("لو المقتطف فيه تاريخ مش النهاردة"), "the answer must be told to say the date");
  // Freshest first, so a 2024 article cannot lead the block.
  assert(block.indexOf("29 أبريل 2026") < block.indexOf("18 ديسمبر 2024"), "the fresher source must come first");
});

const ARABIC_MONTHS_LIST = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

function todayInArabic(): string {
  const now = new Date();
  return `${now.getUTCDate()} ${ARABIC_MONTHS_LIST[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
}

Deno.test("price block: when everything found is weeks old, the answer says how old", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة النهاردة في مصر؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "سعر اللحوم", content: "سعر كيلو الكندوز اليوم الأربعاء 29 أبريل 2026 هو 369 جنيهًا", url: "https://daralmaref.com/News/2505186.aspx" },
        ],
      },
    }),
  });
  assert(grounding?.kind === "price", "the price block must be built");
  assert(
    grounding!.block.includes("أحدث تاريخ ظاهر في المقتطفات هو 29 أبريل 2026"),
    "stale evidence must be named as the newest available, with its date",
  );
  assert(
    grounding!.block.includes("«أحدث سعر لقيته منشور من 29 أبريل 2026»"),
    "the user-facing sentence must be given complete with its date, not as a pointer to the block",
  );
  assert(
    !grounding!.block.includes("ظاهر قدامك"),
    "no phrase may describe the block to the model: it gets copied into the answer",
  );
  assert(
    grounding!.block.includes("قول معاه بالحرف"),
    "the date sentence is bound to the source that carries the date",
  );
  assert(
    !grounding!.block.includes("ظاهر قدامك"),
    "no phrase may describe the block to the model: it gets copied into the answer",
  );
});

Deno.test("price block: evidence dated today carries no staleness line", async () => {
  const grounding = await buildEgyptGrounding({
    text: "بكام كيلو اللحمة النهاردة في مصر؟",
    tavilyKey: "test-key",
    fetchImpl: fakeFetch({
      tavily: {
        results: [
          { title: "سعر اللحوم", content: `سعر كيلو الكندوز اليوم ${todayInArabic()} هو 369 جنيهًا`, url: "https://daralmaref.com/News/2505186.aspx" },
        ],
      },
    }),
  });
  assert(grounding?.kind === "price", "the price block must be built");
  assert(!grounding!.block.includes("أحدث تاريخ ظاهر"), "fresh evidence must not be hedged");
});

Deno.test("price search: a dated price wins over an undated one", async () => {
  const hits = await egyptPriceSearch("بكام كيلو اللحمة النهاردة؟", "test-key", fakeFetch({
    tavily: {
      results: [
        { title: "أسعار اللحوم", content: "اللحوم الطازجة وصلت 414 جنيه للكيلو", url: "https://cairo24.com/2426054" },
        { title: "سعر اللحمة البلدي", content: "البلدي بـ270 جنيه اليوم الأربعاء 18 ديسمبر 2024", url: "https://darelhilal.com/News/2722140.aspx" },
      ],
    },
  }));
  assert(hits.length === 1, `expected only the dated hit, got ${hits.length}`);
  assert(hits[0].url.includes("darelhilal"), "the dated source must survive");
});

Deno.test("price search: an undated price is still used when nothing is dated", async () => {
  const hits = await egyptPriceSearch("بكام كيلو اللحمة النهاردة؟", "test-key", fakeFetch({
    tavily: {
      results: [
        { title: "أسعار اللحوم", content: "اللحوم الطازجة وصلت 414 جنيه للكيلو", url: "https://cairo24.com/2426054" },
      ],
    },
  }));
  assert(hits.length === 1, "a price with no date is better than no price");
});
