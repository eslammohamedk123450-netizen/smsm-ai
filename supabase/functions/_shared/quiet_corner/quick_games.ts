// إكس أو and أربعة في صف — the two quick games of the quiet corner.
//
// They are here for the nights when neither of them wants to sit over a طاولة board: one move, one
// answer, done. Both are pure and both play the same way she does at طاولة — she looks at what the
// board becomes before she picks, and she does not play the same line every time.

import type { Side } from "./backgammon.ts";

/** إكس أو: 9 cells, "you" is X, "her" is O, "" is empty. */
export type XoBoard = string[];

export interface XoState {
  board: XoBoard;
  turn: Side;
  over: boolean;
  winner: Side | "draw" | null;
  /** The winning line, when there is one, for the highlight on screen. */
  line: number[] | null;
}

const LINES: number[][] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function newXo(): XoState {
  return { board: new Array(9).fill(""), turn: "you", over: false, winner: null, line: null };
}

function xoLine(board: XoBoard): number[] | null {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return line;
  }
  return null;
}

export function xoPlay(state: XoState, cell: number): XoState {
  if (state.over || cell < 0 || cell > 8 || state.board[cell]) return state;
  const board = state.board.slice();
  board[cell] = state.turn === "you" ? "X" : "O";
  const line = xoLine(board);
  const full = board.every((c) => c);
  const winner = line ? state.turn : full ? "draw" : null;
  return {
    board,
    turn: state.turn === "you" ? "her" : "you",
    over: Boolean(winner),
    winner,
    line,
  };
}

/** Perfect play, with a wobble: among equally good cells she picks one at random, so a child can
 *  beat her on a good night and an adult never feels talked down to. */
export function xoChoose(state: XoState, rng: () => number, side: Side = state.turn): number | null {
  if (state.over) return null;
  const me = side === "you" ? "X" : "O";
  const them = side === "you" ? "O" : "X";
  const free = state.board.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
  if (free.length === 0) return null;

  const score = (board: XoBoard, toMove: string, depth: number): number => {
    const line = xoLine(board);
    if (line) {
      const owner = board[line[0]];
      if (owner === me) return 10 - depth;
      return depth - 10;
    }
    if (board.every((c) => c)) return 0;
    const results: number[] = [];
    for (let i = 0; i < 9; i++) {
      if (board[i]) continue;
      const next = board.slice();
      next[i] = toMove;
      results.push(score(next, toMove === "X" ? "O" : "X", depth + 1));
    }
    return toMove === me ? Math.max(...results) : Math.min(...results);
  };

  const scored = free.map((cell) => {
    const next = state.board.slice();
    next[cell] = me;
    return { cell, value: score(next, them, 1) };
  });
  const best = Math.max(...scored.map((s) => s.value));
  const top = scored.filter((s) => s.value === best);
  return top[Math.min(top.length - 1, Math.floor(rng() * top.length))].cell;
}

/** أربعة في صف: 7 columns × 6 rows. rows[0] is the bottom row. */
export type FourBoard = number[][]; // 7 columns, each a stack of 1 (his) / 2 (hers)

export interface FourState {
  board: FourBoard;
  turn: Side;
  over: boolean;
  winner: Side | "draw" | null;
  line: Array<[number, number]> | null;
}

export const FOUR_COLUMNS = 7;
export const FOUR_ROWS = 6;

export function newFour(): FourState {
  return {
    board: Array.from({ length: FOUR_COLUMNS }, () => []),
    turn: "you",
    over: false,
    winner: null,
    line: null,
  };
}

function fourLine(board: FourBoard, col: number, row: number, who: number): Array<[number, number]> | null {
  const dirs: Array<[number, number]> = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dc, dr] of dirs) {
    const line: Array<[number, number]> = [[col, row]];
    for (const step of [1, -1]) {
      let c = col + dc * step;
      let r = row + dr * step;
      while (c >= 0 && c < FOUR_COLUMNS && r >= 0 && r < FOUR_ROWS && (board[c][r] ?? 0) === who) {
        line.push([c, r]);
        c += dc * step;
        r += dr * step;
      }
    }
    if (line.length >= 4) return line;
  }
  return null;
}

export function fourDrop(state: FourState, col: number): FourState {
  if (state.over || col < 0 || col >= FOUR_COLUMNS) return state;
  if (state.board[col].length >= FOUR_ROWS) return state;
  const board = state.board.map((c) => c.slice());
  const who = state.turn === "you" ? 1 : 2;
  board[col].push(who);
  const row = board[col].length - 1;
  const line = fourLine(board, col, row, who);
  const full = board.every((c) => c.length === FOUR_ROWS);
  const winner = line ? state.turn : full ? "draw" : null;
  return {
    board,
    turn: state.turn === "you" ? "her" : "you",
    over: Boolean(winner),
    winner,
    line,
  };
}

function fourScore(board: FourBoard, me: number, depth: number, toMove: number, alpha: number, beta: number): number {
  const foe = me === 1 ? 2 : 1;
  const windowScore = (cells: number[]): number => {
    const mine = cells.filter((c) => c === me).length;
    const theirs = cells.filter((c) => c === foe).length;
    if (mine && theirs) return 0;
    if (mine === 4) return 1000;
    if (theirs === 4) return -1000;
    if (mine === 3) return 40;
    if (mine === 2) return 8;
    if (theirs === 3) return -45;
    if (theirs === 2) return -9;
    return 0;
  };
  const at = (c: number, r: number): number => board[c][r] ?? 0;
  let total = 0;
  for (let c = 0; c < FOUR_COLUMNS; c++) {
    for (let r = 0; r < FOUR_ROWS; r++) {
      if (c + 3 < FOUR_COLUMNS) total += windowScore([at(c, r), at(c + 1, r), at(c + 2, r), at(c + 3, r)]);
      if (r + 3 < FOUR_ROWS) total += windowScore([at(c, r), at(c, r + 1), at(c, r + 2), at(c, r + 3)]);
      if (c + 3 < FOUR_COLUMNS && r + 3 < FOUR_ROWS) {
        total += windowScore([at(c, r), at(c + 1, r + 1), at(c + 2, r + 2), at(c + 3, r + 3)]);
      }
      if (c + 3 < FOUR_COLUMNS && r - 3 >= 0) {
        total += windowScore([at(c, r), at(c + 1, r - 1), at(c + 2, r - 2), at(c + 3, r - 3)]);
      }
    }
  }
  // A centre column is worth more than an edge, the way it is on a real board.
  total += board[3].length * 3;
  return toMove === me ? total + depth : total - depth;
}

/** Depth 4 look-ahead. Enough to punish a careless drop and to build its own threats, fast enough
 *  that the answer lands while the person is still looking at the board. */
export function fourChoose(state: FourState, rng: () => number, side: Side = state.turn): number | null {
  if (state.over) return null;
  const me = side === "you" ? 1 : 2;
  const foe = me === 1 ? 2 : 1;
  const open = state.board.map((c, i) => (c.length < FOUR_ROWS ? i : -1)).filter((i) => i >= 0);
  if (open.length === 0) return null;

  const drop = (board: FourBoard, col: number, who: number): FourBoard => {
    const next = board.map((c) => c.slice());
    next[col].push(who);
    return next;
  };
  const wins = (board: FourBoard, col: number, who: number): boolean => {
    const row = board[col].length - 1;
    return fourLine(board, col, row, who) !== null;
  };
  const search = (board: FourBoard, toMove: number, depth: number, alpha: number, beta: number): number => {
    if (depth === 0) return fourScore(board, me, depth, toMove, alpha, beta);
    let best = toMove === me ? -Infinity : Infinity;
    const order = [3, 2, 4, 1, 5, 0, 6].filter((c) => board[c].length < FOUR_ROWS);
    for (const col of order) {
      const next = drop(board, col, toMove);
      const terminal = wins(next, col, toMove);
      const value = terminal
        ? (toMove === me ? 1000 + depth : -1000 - depth)
        : search(next, toMove === me ? foe : me, depth - 1, alpha, beta);
      if (toMove === me) {
        best = Math.max(best, value);
        alpha = Math.max(alpha, best);
      } else {
        best = Math.min(best, value);
        beta = Math.min(beta, best);
      }
      if (beta <= alpha) break;
    }
    return best;
  };

  const scored = open.map((col) => {
    const next = drop(state.board, col, me);
    const value = wins(next, col, me) ? 5000 : search(next, foe, 4, -Infinity, Infinity);
    return { col, value };
  });
  const best = Math.max(...scored.map((s) => s.value));
  const top = scored.filter((s) => s.value === best);
  return top[Math.min(top.length - 1, Math.floor(rng() * top.length))].col;
}
