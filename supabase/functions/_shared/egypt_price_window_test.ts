import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { egyptPriceSearch } from "./egypt_grounding.ts";

// v607, 20 Dec: «الدولار بكام النهاردة» answered from a page dated 2026-09-30. Nothing in the search asked
// for anything recent, so the provider ranked an evergreen page first and the answer called it today's.
// The window is asked for now, and it is the subject's window, not one number for every price.

const hit = (published: string) => ({
  results: [{ title: "سعر الدولار", url: "https://www.cbe.org.eg/ar/exchange-rates", content: "سعر الدولار 52.02 جنيه", published_date: published }],
});

function capture(replies: Array<ReturnType<typeof hit>>) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = ((_url: string, init?: { body?: string }) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    const next = replies[Math.min(bodies.length - 1, replies.length - 1)];
    return Promise.resolve({ ok: true, json: () => Promise.resolve(next), text: () => Promise.resolve("") });
  }) as never;
  return { bodies, fetchImpl };
}

Deno.test("a currency question asks inside two days", async () => {
  const { bodies, fetchImpl } = capture([hit("2026-12-19")]);
  const hits = await egyptPriceSearch("الدولار بكام النهاردة؟ مصر 2026", "key", fetchImpl, 2);
  assertEquals(bodies[0].topic, "news");
  assertEquals(bodies[0].days, 2);
  assertEquals(hits.length, 1);
  assertEquals(hits[0].published, "2026-12-19");
});

Deno.test("iron asks inside a month, and an announced price asks for no window at all", async () => {
  const iron = capture([hit("2026-12-01")]);
  await egyptPriceSearch("سعر الحديد النهاردة", "key", iron.fetchImpl, 30);
  assertEquals(iron.bodies[0].days, 30);

  const butane = capture([hit("2024-06-01")]);
  await egyptPriceSearch("أنبوبة البوتاجاز بكام", "key", butane.fetchImpl, null);
  assertEquals("topic" in butane.bodies[0], false, "an announced price asked for a news window");
  assertEquals("days" in butane.bodies[0], false);
});

Deno.test("an empty window is not an empty market: the plain search runs and its row is kept", async () => {
  // The parent's rule, and the reason the row is not dropped: an old price is real information. If the
  // window comes back empty, the answer must be able to say the date it has, not "I found nothing".
  const { bodies, fetchImpl } = capture([{ results: [] }, hit("2026-09-30")]);
  const hits = await egyptPriceSearch("الدولار بكام النهاردة؟", "key", fetchImpl, 2);
  assertEquals(bodies.length, 2);
  assertEquals(bodies[0].days, 2);
  assertEquals("days" in bodies[1], false);
  assertEquals(hits.length, 1);
  assertEquals(hits[0].published, "2026-09-30");
});

Deno.test("no key means no call, window or not", async () => {
  const { bodies, fetchImpl } = capture([hit("2026-12-19")]);
  assertEquals(await egyptPriceSearch("الدولار بكام", "", fetchImpl, 2), []);
  assertEquals(bodies.length, 0);
});
