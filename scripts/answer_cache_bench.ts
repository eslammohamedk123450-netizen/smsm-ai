// Answer cache benchmark: what the cache would do on real traffic.
//
// It reads a JSON array of real user messages ({ user_id, content }) and replays
// them through the same gate the router uses, in the order they arrived, so the
// numbers are the cache's behaviour on traffic that actually happened rather
// than an assumption about repeat rates.
//
// Produce the input with read-only SQL:
//   select user_id::text, content, created_at::text
//   from public.suly_messages where role = 'user' order by created_at;
//
// Run:
//   deno run --allow-read scripts/answer_cache_bench.ts /tmp/prompts.json

import {
  AGENT_STEP_BASELINE_INPUT_TOKENS,
  buildAnswerCacheKeys,
  planAnswerCache,
} from "../supabase/functions/_shared/answer_cache.ts";

interface Row {
  user_id: string;
  content: string;
}

const path = Deno.args[0];
if (!path) {
  console.error("usage: deno run --allow-read scripts/answer_cache_bench.ts <prompts.json>");
  Deno.exit(2);
}

const rows = JSON.parse(await Deno.readTextFile(path)) as Row[];
const seen = new Set<string>();
const reasons = new Map<string, number>();
let eligible = 0;
let hits = 0;

for (const row of rows) {
  const plan = planAnswerCache({
    userId: row.user_id,
    userMessage: row.content,
    mode: "chat",
    featureKey: "general",
    systemPrompt: "bench",
    routingMode: "auto",
    temperature: 0.7,
  });
  if (!plan.eligible) {
    const key = plan.reason.startsWith("live_state:") ? "live_state" : plan.reason;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
    continue;
  }
  eligible += 1;
  const keys = await buildAnswerCacheKeys({
    userId: row.user_id,
    userMessage: row.content,
    mode: "chat",
    featureKey: "general",
    systemPrompt: "bench",
    routingMode: "auto",
    temperature: 0.7,
  });
  const identity = `${row.user_id}|${keys.promptHash}`;
  if (seen.has(identity)) hits += 1;
  else seen.add(identity);
}

const total = rows.length;
const tokens = hits * AGENT_STEP_BASELINE_INPUT_TOKENS;
console.log(JSON.stringify({
  asks: total,
  eligible,
  refused: total - eligible,
  refused_by_reason: Object.fromEntries([...reasons.entries()].sort((a, b) => b[1] - a[1])),
  requests_avoided: hits,
  hit_rate_percent: total === 0 ? 0 : Number(((hits / total) * 100).toFixed(1)),
  tokens_saved: tokens,
  agent_steps_equivalent: Number((tokens / AGENT_STEP_BASELINE_INPUT_TOKENS).toFixed(2)),
  basis: "2545 input tokens per avoided step",
}, null, 2));
