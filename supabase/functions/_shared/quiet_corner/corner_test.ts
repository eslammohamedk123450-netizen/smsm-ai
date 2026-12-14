// What she remembers and how she says it. These are the lines a person actually reads, so the tests
// check the words, not only the numbers.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  ar,
  cairoDay,
  cornerContextLine,
  durationWords,
  FILMS,
  gameInfo,
  lastSessionLine,
  memoryLine,
  pointsFor,
  proposeFilms,
  todayScore,
  type CornerGame,
} from "./corner.ts";

const NOW = new Date("2026-12-14T04:00:00+02:00");

function game(over: Partial<CornerGame> = {}): CornerGame {
  return {
    game: "tawla",
    result: "her",
    pointsYou: 0,
    pointsHer: 2,
    playedAt: "2026-12-13T23:40:00+02:00",
    seconds: 40 * 60,
    ...over,
  };
}

Deno.test("الركن: numbers and durations read in Arabic", () => {
  assertEquals(ar(2026), "٢٠٢٦");
  assertEquals(durationWords(40), "٤٠ دقيقة");
  assertEquals(durationWords(60), "ساعة");
  assertEquals(durationWords(97), "ساعة و٣٧ دقيقة");
  assertEquals(durationWords(120), "ساعتين");
  assertEquals(durationWords(127), "ساعتين و٧ دقيقة");
});

Deno.test("الركن: 'امبارح' is his yesterday in Cairo, not the server's", () => {
  assertEquals(cairoDay("2026-12-13T23:40:00+02:00"), "2026-12-13");
  assertEquals(cairoDay("2026-12-14T00:30:00+02:00"), "2026-12-14");
  // 22:30 UTC on the 13th is already the 14th in Cairo.
  assertEquals(cairoDay("2026-12-13T22:30:00Z"), "2026-12-14");
});

Deno.test("الركن: the empty corner says so, without pretending", () => {
  assertEquals(memoryLine([], NOW), "لسه مفيش نتايج بينا. أول لعبة هتبقى هي البداية.");
  assertEquals(lastSessionLine([], NOW), "");
  assertEquals(cornerContextLine([], NOW), "");
});

Deno.test("الركن: a loss for him is offered back, a win is not", () => {
  const sheWon = memoryLine([game({ result: "her", pointsHer: 2 })], NOW);
  assert(sheWon.includes("كسبتك"), sheWon);
  assert(sheWon.includes("تحب تاخد حقك"), sheWon);

  const heWon = memoryLine([game({ result: "you", pointsYou: 2, pointsHer: 1 })], NOW);
  assert(heWon.includes("كسبتني"), heWon);
  assert(heWon.includes("٢–١"), heWon);
  assert(heWon.includes("امبارح"), heWon);
  assert(!heWon.includes("تاخد حقك"), heWon);
});

Deno.test("الركن: two wins in a row are named as a run", () => {
  const line = memoryLine([
    game({ result: "you", pointsYou: 1, pointsHer: 0, playedAt: "2026-12-13T23:40:00+02:00" }),
    game({ result: "you", pointsYou: 2, pointsHer: 0, playedAt: "2026-12-12T22:00:00+02:00" }),
  ], NOW);
  assert(line.includes("مرتين ورا بعض"), line);
});

Deno.test("الركن: today's score only counts today", () => {
  const games = [
    game({ result: "you", pointsYou: 2, pointsHer: 1, playedAt: "2026-12-14T01:10:00+02:00" }),
    game({ result: "her", pointsYou: 0, pointsHer: 1, playedAt: "2026-12-14T00:20:00+02:00" }),
    game({ result: "you", pointsYou: 3, pointsHer: 0, playedAt: "2026-12-13T22:00:00+02:00" }),
  ];
  const score = todayScore(games, NOW);
  assertEquals(score.you, 2);
  assertEquals(score.her, 2);
  assertEquals(score.games, 2);
});

Deno.test("الركن: the last session line has the day, the clock and how long we sat", () => {
  const line = lastSessionLine([game()], NOW);
  assertEquals(line, "آخر مرة قعدنا: امبارح ١١:٤٠ بالليل، وقعدنا ٤٠ دقيقة.");
});

Deno.test("الركن: the line the bot gets names the game and asks for restraint", () => {
  const line = cornerContextLine([game()], NOW);
  assert(line.includes("الركن الهادي"), line);
  assert(line.includes("طاولة"), line);
  assert(line.includes("مرة واحدة"), line);
});

Deno.test("الركن: three different films come back, and the chosen one is one of them", () => {
  let seed = 5;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 50; i++) {
    const proposal = proposeFilms([game()], rng);
    assertEquals(proposal.films.length, 3);
    assertEquals(new Set(proposal.films.map((f) => f.id)).size, 3);
    assert(proposal.films.some((f) => f.id === proposal.chosen.id));
    assert(proposal.line.includes("تحب نتفرجه سوا"), proposal.line);
  }
});

Deno.test("الركن: every film on the shelf has a run time and a reason", () => {
  for (const film of FILMS) {
    assert(film.minutes > 60 && film.minutes < 240, `${film.id}: ${film.minutes}`);
    assert(film.why.length > 10, film.id);
    assert(film.title.length > 2, film.id);
  }
});

Deno.test("الركن: a gammon is worth two points, a backgammon three", () => {
  assertEquals(pointsFor("you", 1), { you: 1, her: 0 });
  assertEquals(pointsFor("her", 2), { you: 0, her: 2 });
  assertEquals(pointsFor("her", 3), { you: 0, her: 3 });
  assertEquals(pointsFor("draw", 1), { you: 0, her: 0 });
});

Deno.test("الركن: every game in the catalog has a name and a way in", () => {
  for (const id of ["tawla", "four", "xo"] as const) {
    const info = gameInfo(id);
    assertEquals(info.id, id);
    assert(info.name.length > 1);
    assert(info.howTo.length > 10);
  }
});
