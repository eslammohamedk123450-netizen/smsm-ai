// Batch D: the mobile set - React Native performance, Expo Router navigation, RNTL tests and data
// fetching. All four are pure text, so they land under one shared proof: each skill's distinctive
// rules must reach the model, and a request must reach it too. The mutation is recorded in the commit.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const CASES: Record<string, { ask: string; markers: string[] }> = {
  "mobile.rn_performance": { ask: "شاشة التطبيق", markers: ["FlatList", "FlashList", "useMemo", "cold start"] },
  "mobile.expo_router": { ask: "شاشة التطبيق", markers: ["_layout.tsx", "kebab-case", "Link.Preview", "formSheet"] },
  "mobile.rn_testing": { ask: "شاشة التطبيق", markers: ["getByRole", "userEvent", "waitFor", "v14"] },
  "mobile.expo_data": { ask: "شاشة التطبيق", markers: ["EXPO_PUBLIC_", "التحميل مش الفراغ", "expo/fetch", "ListEmptyComponent"] },
};

for (const id of Object.keys(CASES)) {
  Deno.test(`${id}: is registered and hands its rules to the model`, async () => {
    const { ctx, capture } = stubCtx();
    const result = await runSkill(id, { text: CASES[id].ask }, ctx);
    assert(result.ok, `${id}: ${result.text}`);
    const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
    assert(prompt.includes(CASES[id].ask), `${id} never sent the request to the model`);
    for (const marker of CASES[id].markers) {
      assert(prompt.includes(marker), `${id} lost its rule: ${marker}`);
    }
  });
}

Deno.test("mobile.rn_performance: the four mobile prompts are distinct", async () => {
  const seen = new Set<string>();
  for (const id of Object.keys(CASES)) {
    const { ctx, capture } = stubCtx();
    await runSkill(id, { text: CASES[id].ask }, ctx);
    const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
    assert(!seen.has(prompt), `${id} sends a prompt another mobile skill already sends`);
    seen.add(prompt);
  }
});
