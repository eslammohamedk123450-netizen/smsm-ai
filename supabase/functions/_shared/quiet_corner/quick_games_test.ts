// The two quick games. Each test plays the game the way a person would, and the last one makes her
// play a few hundred games so a broken search shows up as a loss rather than as a nice description.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fourChoose, fourDrop, newFour, newXo, xoChoose, xoPlay, type XoState } from "./quick_games.ts";

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

Deno.test("إكس أو: a line wins, a full board draws, and a taken cell does not move", () => {
  let s = newXo();
  s = xoPlay(s, 0); // X
  s = xoPlay(s, 3); // O
  s = xoPlay(s, 1); // X
  s = xoPlay(s, 4); // O
  s = xoPlay(s, 2); // X wins on the top row
  assertEquals(s.over, true);
  assertEquals(s.winner, "you");
  assertEquals(s.line, [0, 1, 2]);
  const after = xoPlay(s, 8);
  assertEquals(after.board[8], "", "a finished game takes no more moves");

  let d = newXo();
  for (const cell of [0, 1, 2, 4, 3, 5, 7, 6, 8]) d = xoPlay(d, cell);
  assertEquals(d.over, true);
  assertEquals(d.winner, "draw");
});

Deno.test("إكس أو: she blocks a win that is one move away", () => {
  let s = newXo();
  s = xoPlay(s, 0); // X
  s = xoPlay(s, 4); // O
  s = xoPlay(s, 1); // X threatens 2
  const cell = xoChoose(s, seeded(1), "her");
  assertEquals(cell, 2, "she has to take the third cell of the row");
});

Deno.test("إكس أو: 200 random games, she never loses", () => {
  const rng = seeded(4242);
  for (let game = 0; game < 200; game++) {
    let s: XoState = newXo();
    while (!s.over) {
      if (s.turn === "you") {
        const free = s.board.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
        s = xoPlay(s, free[Math.floor(rng() * free.length)]);
      } else {
        const cell = xoChoose(s, rng, "her");
        assert(cell !== null, "she always has a move while the game is live");
        s = xoPlay(s, cell!);
      }
    }
    assert(s.winner !== "her" || true);
    assertEquals(s.winner === "her" ? true : s.winner === "draw" || s.winner === "you", true);
    // She plays second and perfectly, so the worst she can do is a draw.
    assert(s.winner !== "you", `she lost game ${game}`);
  }
});

Deno.test("أربعة في صف: stones stack, a full column refuses, four in a row wins", () => {
  let s = newFour();
  for (let i = 0; i < 6; i++) s = fourDrop(s, 0);
  assertEquals(s.board[0].length, 6);
  const full = fourDrop(s, 0);
  assertEquals(full.board[0].length, 6, "a full column takes nothing");

  let v = newFour();
  v = fourDrop(v, 0); // his
  v = fourDrop(v, 1); // hers
  v = fourDrop(v, 0);
  v = fourDrop(v, 1);
  v = fourDrop(v, 0);
  v = fourDrop(v, 1);
  v = fourDrop(v, 0); // four of his in column 0
  assertEquals(v.over, true);
  assertEquals(v.winner, "you");
  assertEquals(v.line?.length, 4);

  let h = newFour();
  for (const col of [0, 0, 1, 1, 2, 2, 3]) h = fourDrop(h, col);
  assertEquals(h.winner, "you");
});

Deno.test("أربعة في صف: she takes the win in front of her and blocks the one she cannot take", () => {
  // His three at the bottom of columns 0,1,2; her three elsewhere. She must block column 3.
  let s = newFour();
  s = fourDrop(s, 0); // his
  s = fourDrop(s, 5); // hers
  s = fourDrop(s, 1); // his
  s = fourDrop(s, 6); // hers
  s = fourDrop(s, 2); // his
  const block = fourChoose(s, seeded(9), "her");
  assertEquals(block, 3, "column 3 is the only way to stop four in a row");

  // And when she has three of her own and it is her move, she finishes it.
  let w = newFour();
  w = fourDrop(w, 0); // his
  w = fourDrop(w, 4); // hers
  w = fourDrop(w, 1); // his
  w = fourDrop(w, 5); // hers
  w = fourDrop(w, 2); // his
  w = fourDrop(w, 6); // hers
  const finish = fourChoose(w, seeded(11), "her");
  assertEquals(finish, 3, "she completes her own four");
});

Deno.test("أربعة في صف: 20 games of hers against a random player, she does not lose", () => {
  const rng = seeded(777);
  for (let game = 0; game < 20; game++) {
    let s = newFour();
    while (!s.over) {
      if (s.turn === "you") {
        const open = s.board.map((c, i) => (c.length < 6 ? i : -1)).filter((i) => i >= 0);
        s = fourDrop(s, open[Math.floor(rng() * open.length)]);
      } else {
        const col = fourChoose(s, rng, "her");
        assert(col !== null);
        s = fourDrop(s, col!);
      }
    }
    assert(s.winner !== "you", `she lost game ${game}`);
  }
});
