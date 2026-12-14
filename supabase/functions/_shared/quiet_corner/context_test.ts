// The corner line the router puts in front of the model: one sentence, or nothing.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { readCornerContext, rowsToGames } from "./context.ts";

const NOW = new Date("2026-12-14T04:00:00+02:00");

function stub(rows: unknown, opts: { error?: unknown; throw?: boolean } = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    supabase: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (opts.throw) throw new Error("boom");
        return Promise.resolve({ data: rows, error: opts.error ?? null });
      },
    },
  };
}

Deno.test("الركن في البوت: the last games become one line", async () => {
  const s = stub([
    { game: "tawla", result: "her", points_you: 0, points_her: 2, seconds: 2400, played_at: "2026-12-13T23:40:00+02:00" },
  ]);
  const block = await readCornerContext(s.supabase, "user-1", NOW);
  assert(block && block.includes("الركن الهادي"), String(block));
  assert(block!.includes("طاولة"));
  assert(block!.includes("مرة واحدة"), "the line has to ask the model not to repeat it");
  assertEquals(s.calls[0].name, "suly_corner_games_for");
  assertEquals(s.calls[0].args.p_user, "user-1");
});

Deno.test("الركن في البوت: an account that never played gets no block", async () => {
  assertEquals(await readCornerContext(stub([]).supabase, "user-1", NOW), null);
  assertEquals(await readCornerContext(stub(null).supabase, "user-1", NOW), null);
});

Deno.test("الركن في البوت: a failed read is silence, not a wrong memory", async () => {
  assertEquals(await readCornerContext(stub(null, { error: { message: "nope" } }).supabase, "user-1", NOW), null);
  assertEquals(await readCornerContext(stub(null, { throw: true }).supabase, "user-1", NOW), null);
});

Deno.test("الركن في البوت: rows that make no sense are dropped, not trusted", () => {
  const games = rowsToGames([
    { game: "tawla", result: "you", points_you: 1, points_her: 0, seconds: 60, played_at: "2026-12-13T23:40:00+02:00" },
    { game: "chess", result: "you", points_you: 1, points_her: 0, seconds: 60, played_at: "2026-12-13T23:40:00+02:00" },
    { game: "xo", result: "nobody", points_you: 1, points_her: 0, seconds: 60, played_at: "2026-12-13T23:40:00+02:00" },
    { game: "four", result: "draw", points_you: 0, points_her: 0, seconds: 30, played_at: "2026-12-13T22:00:00+02:00" },
  ] as never);
  assertEquals(games.length, 2);
  assertEquals(games.map((g) => g.game).join(","), "tawla,four");
});
