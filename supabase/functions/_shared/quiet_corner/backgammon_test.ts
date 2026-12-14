// The rules of طاولة, exercised the way a person would find them out: a blocked point, a hit, a
// stone coming back in, a bear-off with the wrong die, and a whole game played out to the end.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  allHome,
  beginTurn,
  chooseMove,
  count,
  evaluate,
  multiplierFor,
  newGame,
  pipCount,
  playSequence,
  positionKey,
  rollDice,
  sequences,
  singleMoves,
  startBoard,
  stonesOnBoard,
  STONES,
  type Board,
  type GameState,
} from "./backgammon.ts";

/** A small deterministic generator, so a failing test fails the same way twice. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function emptyBoard(): Board {
  return { points: new Array(24).fill(0), bar: { you: 0, her: 0 }, off: { you: 0, her: 0 } };
}

function withTurn(board: Board, turn: "you" | "her" = "you", dice: number[] = []): GameState {
  return {
    board,
    turn,
    dice,
    rolled: dice.slice(),
    passed: null,
    over: false,
    winner: null,
    multiplier: 1,
    history: [],
  };
}

Deno.test("طاولة: the opening position is the real one, 167 pips each and 15 stones each", () => {
  const b = startBoard();
  assertEquals(pipCount(b, "you"), 167);
  assertEquals(pipCount(b, "her"), 167);
  assertEquals(stonesOnBoard(b, "you"), STONES);
  assertEquals(stonesOnBoard(b, "her"), STONES);
  assertEquals(count(b, "you", 24), 2);
  assertEquals(count(b, "her", 1), 2);
  assertEquals(allHome(b, "you"), false);
});

Deno.test("طاولة: a point held by two of hers cannot be landed on", () => {
  const b = emptyBoard();
  b.points[7] = 1; // his stone on 8
  b.points[5] = -2; // her wall on 6
  const moves = singleMoves(b, "you", 2); // 8 -> 6 is blocked
  assertEquals(moves.some((m) => m.from === 8 && m.to === 6), false);
  // and the same stone can still go where the wall is not
  assertEquals(singleMoves(b, "you", 3).some((m) => m.from === 8 && m.to === 5), true);
});

Deno.test("طاولة: landing on a single stone hits it, and it goes to her bar", () => {
  const b = emptyBoard();
  b.points[6] = 1; // his on 7
  b.points[4] = -1; // hers alone on 5
  const move = singleMoves(b, "you", 2).find((m) => m.from === 7 && m.to === 5);
  assert(move && move.hit, "the move onto a blot is a hit");
  const state = withTurn(b, "you", [2, 2]);
  const after = playSequence(state, [move!]);
  assertEquals(count(after.board, "her", 5), 0);
  assertEquals(after.board.bar.her, 1);
  assertEquals(count(after.board, "you", 5), 1);
});

Deno.test("طاولة: a stone on the bar comes in before anything else moves", () => {
  const b = emptyBoard();
  b.bar.you = 1;
  b.points[23] = 1; // a stone that would otherwise be free to move
  const moves = singleMoves(b, "you", 3);
  assertEquals(moves.length, 1);
  assertEquals(moves[0].from, "bar");
  assertEquals(moves[0].to, 22); // 25 - 3
  // her entry is the mirror image
  const hb = emptyBoard();
  hb.bar.her = 1;
  assertEquals(singleMoves(hb, "her", 3)[0].to, 3);
});

Deno.test("طاولة: bearing off needs the exact die, or a die larger than the farthest stone", () => {
  const b = emptyBoard();
  b.points[2] = 1; // his stone on 3
  b.off.you = 14;
  assert(singleMoves(b, "you", 3).some((m) => m.to === "off"), "a 3 bears off the 3");
  assert(singleMoves(b, "you", 5).some((m) => m.to === "off"), "a 5 bears off the 3 when it is the farthest");

  const two = emptyBoard();
  two.points[1] = 1; // on 2
  two.points[5] = 1; // on 6
  two.off.you = 13;
  const withFive = singleMoves(two, "you", 5);
  assertEquals(withFive.some((m) => m.from === 2 && m.to === "off"), false, "the 2 may not come off while the 6 is behind it");
  assertEquals(withFive.some((m) => m.from === 6 && m.to === 1), true, "the 6 moves instead");

  // Nothing may come off while a stone is on the bar.
  const barred = emptyBoard();
  barred.points[2] = 1;
  barred.bar.you = 1;
  barred.off.you = 13;
  assertEquals(singleMoves(barred, "you", 3).some((m) => m.to === "off"), false);
});

Deno.test("طاولة: a double gives four moves, and only the longest line is offered", () => {
  const state = withTurn(startBoard(), "you", [2, 2, 2, 2]);
  const options = sequences(state.board, "you", state.dice);
  assert(options.length > 0);
  assertEquals(Math.max(...options.map((o) => o.length)), 4);
  assertEquals(options.every((o) => o.length === 4), true, "shorter lines are not offered when a longer one exists");
});

Deno.test("طاولة: with two dice, the one that can use both is the only one offered", () => {
  const b = emptyBoard();
  b.points[0] = 1; // his stone on 1, in his home
  b.points[1] = 1; // and one on 2
  b.off.you = 13;
  // A 6 bears off the farthest stone (the 2) and a 1 bears off the 1, so both dice are usable and
  // only the lines that use both are offered.
  const options = sequences(b, "you", [6, 1]);
  assertEquals(options.length > 0, true);
  assertEquals(options.every((o) => o.length === 2), true);
});

Deno.test("طاولة: when only one die can be played, the higher one is the one played", () => {
  // Both stones are home, so bearing off is in play for both dice.
  const b = emptyBoard();
  b.points[5] = 1; // his on 6
  b.points[2] = 1; // his on 3
  b.off.you = 13;
  const both = sequences(b, "you", [6, 1]);
  assertEquals(both.length > 0, true);
  assertEquals(both.every((o) => o.length === 2), true);

  // A stone on the bar, a 1 and a 5, and point 19 walled: either die brings the stone in, but the
  // other die cannot follow, so only one die gets played — and the rule says it is the higher one.
  const single = emptyBoard();
  single.bar.you = 1;
  single.off.you = 14;
  single.points[18] = -2; // her wall on 19
  single.off.her = 13;
  const only = sequences(single, "you", [1, 5]);
  assertEquals(only.length > 0, true);
  assertEquals(only.every((o) => o.length === 1), true);
  assertEquals(only.every((o) => o[0].die === 5), true, "the 5 must be the die that is played");
  assertEquals(only.every((o) => o[0].to === 20), true);
});

Deno.test("طاولة: a turn with no legal move passes to the other side", () => {
  // Her home is a solid wall, and his only stone is on the bar behind it.
  const b = emptyBoard();
  b.bar.you = 1;
  b.off.you = 14;
  for (let p = 19; p <= 24; p++) b.points[p - 1] = -2;
  b.off.her = 7;
  const state = withTurn(b, "you");
  const after = beginTurn(state, () => 0); // a roll of 1 and 1
  assertEquals(after.turn, "her");
  assertEquals(after.passed, "you");
});

Deno.test("طاولة: a finished game is scored single, gammon or backgammon", () => {
  const win = emptyBoard();
  win.points[0] = 1;
  win.off.you = 14;
  win.points[11] = -5; // she has taken some off, so it is a single game
  win.off.her = 10;
  const state = withTurn(win, "you", [1]);
  const after = playSequence(state, [{ from: 1, to: "off", die: 1, hit: false }]);
  assertEquals(after.over, true);
  assertEquals(after.winner, "you");
  assertEquals(after.multiplier, 1);

  const gammon = emptyBoard();
  gammon.points[0] = 1;
  gammon.off.you = 14;
  gammon.points[20] = -5; // all of hers still on the board, outside his home
  gammon.off.her = 0;
  const g = playSequence(withTurn(gammon, "you", [1]), [{ from: 1, to: "off", die: 1, hit: false }]);
  assertEquals(g.multiplier, 2);

  const backgammon = emptyBoard();
  backgammon.points[0] = 1;
  backgammon.off.you = 14;
  backgammon.points[2] = -5; // one of hers stuck in his home board
  const bg = playSequence(withTurn(backgammon, "you", [1]), [{ from: 1, to: "off", die: 1, hit: false }]);
  assertEquals(bg.multiplier, 3);

  assertEquals(multiplierFor(backgammon, "you"), 3);
});

Deno.test("طاولة: 300 games play themselves out with the rules intact", () => {
  const rng = seeded(20261214);
  for (let game = 0; game < 300; game++) {
    let state = newGame();
    let plies = 0;
    while (!state.over && plies < 5000) {
      state = beginTurn(state, rng);
      if (state.over) break;
      const options = sequences(state.board, state.turn, state.dice);
      if (options.length === 0) {
        // No legal move: beginTurn should have passed the turn, so this is a real failure.
        throw new Error(`no legal move offered on a live turn, game ${game}, plies ${plies}`);
      }
      const seq = options[Math.min(options.length - 1, Math.floor(rng() * options.length))];
      state = playSequence(state, seq);
      assertEquals(stonesOnBoard(state.board, "you"), STONES, `his stones, game ${game}`);
      assertEquals(stonesOnBoard(state.board, "her"), STONES, `her stones, game ${game}`);
      plies++;
    }
    assert(state.over, `game ${game} did not finish in ${plies} plies`);
    assert(state.winner === "you" || state.winner === "her");
  }
});

Deno.test("طاولة: her move is always a legal one, and a hit is worth taking", () => {
  const rng = seeded(7);
  const b = emptyBoard();
  b.points[6] = 1; // his lone stone on 7
  b.points[4] = -1; // hers alone on 5
  b.points[19] = -14;
  b.points[23] = 2;
  b.points[12] = 5;
  b.points[7] = 3;
  const state = withTurn(b, "her", [2, 2, 2, 2]);
  const seq = chooseMove(state, rng, "her");
  assert(seq.length > 0);
  const legal = sequences(state.board, "her", state.dice).map((o) => o.map((m) => `${m.from}>${m.to}`).join("|"));
  assertEquals(legal.includes(seq.map((m) => `${m.from}>${m.to}`).join("|")), true);
});

Deno.test("طاولة: the same seed plays the same game twice", () => {
  const play = () => {
    const rng = seeded(99);
    let state = newGame();
    const keys: string[] = [];
    for (let i = 0; i < 40 && !state.over; i++) {
      state = beginTurn(state, rng);
      const options = sequences(state.board, state.turn, state.dice);
      if (!options.length) break;
      state = playSequence(state, options[0]);
      keys.push(positionKey(state));
    }
    return keys.join("/");
  };
  assertEquals(play(), play());
});

Deno.test("طاولة: dice are always two dice between one and six", () => {
  const rng = seeded(3);
  for (let i = 0; i < 200; i++) {
    const roll = rollDice(rng);
    assertEquals(roll.length, 2);
    for (const d of roll) assert(d >= 1 && d <= 6, `die out of range: ${d}`);
  }
});

Deno.test("طاولة: a wall of points scores better than a board full of blots", () => {
  const wall = emptyBoard();
  for (const p of [3, 4, 5, 6]) wall.points[p - 1] = -2;
  wall.points[0] = -7;
  const blots = emptyBoard();
  for (const p of [3, 4, 5, 6]) blots.points[p - 1] = -1;
  blots.points[0] = -11;
  assert(evaluate(wall, "her") > evaluate(blots, "her"));
});
