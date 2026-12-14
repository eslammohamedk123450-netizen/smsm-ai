// طاولة (backgammon) — the rules, nothing else.
//
// The quiet corner needs a game two people can actually finish, and the one he named in the mockups
// is طاولة. So this file is the whole rule set: the board, the dice, what a legal move is, when you
// may bear off, what happens to a hit stone, and who won and by how much. It is pure: no clock, no
// network, no randomness of its own — the dice arrive from a function the caller passes in, so a
// test can replay the same game twice and get the same answer.
//
// Conventions, fixed once here so every other file can rely on them:
//   - points[i] is point i+1 of the standard numbering, i = 0..23.
//   - a positive count is his stone, a negative count is hers.
//   - he moves from point 24 down to point 1 and bears off past 1; she moves from 1 up to 24 and
//     bears off past 24. So home is 1..6 for him and 19..24 for her.
//   - entering from the bar: he comes in at 25 - die, she at die.

export type Side = "you" | "her";

export interface Board {
  /** 24 points. Positive = his stones, negative = hers. */
  points: number[];
  bar: Record<Side, number>;
  off: Record<Side, number>;
}

export interface SingleMove {
  from: number | "bar";
  to: number | "off";
  die: number;
  hit: boolean;
}

export interface GameState {
  board: Board;
  turn: Side;
  /** Dice still to be played this turn. */
  dice: number[];
  /** What was rolled at the start of this turn, kept for the message under the board. */
  rolled: number[];
  /** The side whose turn was skipped for want of a legal move, until the next roll. */
  passed: Side | null;
  over: boolean;
  winner: Side | null;
  /** 1 single, 2 gammon, 3 backgammon. */
  multiplier: 1 | 2 | 3;
  /** Completed moves, for the turn log. */
  history: SingleMove[];
}

export const STONES = 15;

export function startBoard(): Board {
  const points = new Array<number>(24).fill(0);
  // Standard opening position. He is the one moving down the board.
  points[23] = 2; // his, on 24
  points[12] = 5; // his, on 13
  points[7] = 3; // his, on 8
  points[5] = 5; // his, on 6
  points[0] = -2; // hers, on 1
  points[11] = -5; // hers, on 12
  points[16] = -3; // hers, on 17
  points[18] = -5; // hers, on 19
  return { points, bar: { you: 0, her: 0 }, off: { you: 0, her: 0 } };
}

export function newGame(): GameState {
  return {
    board: startBoard(),
    turn: "you",
    dice: [],
    rolled: [],
    passed: null,
    over: false,
    winner: null,
    multiplier: 1,
    history: [],
  };
}

export function cloneState(s: GameState): GameState {
  return {
    board: {
      points: s.board.points.slice(),
      bar: { ...s.board.bar },
      off: { ...s.board.off },
    },
    turn: s.turn,
    dice: s.dice.slice(),
    rolled: s.rolled.slice(),
    passed: s.passed,
    over: s.over,
    winner: s.winner,
    multiplier: s.multiplier,
    history: s.history.slice(),
  };
}

/** Two dice from the caller's generator. The generator returns [0,1). */
export function rollDice(rng: () => number): number[] {
  const die = () => 1 + Math.min(5, Math.floor(rng() * 6));
  return [die(), die()];
}

const other = (side: Side): Side => (side === "you" ? "her" : "you");
const sign = (side: Side): number => (side === "you" ? 1 : -1);

/** Point number (1..24) for array index, and back. */
const num = (index: number): number => index + 1;
const index = (point: number): number => point - 1;

/** How many stones of `side` stand on point (1..24). */
export function count(b: Board, side: Side, point: number): number {
  const v = b.points[index(point)] ?? 0;
  return side === "you" ? Math.max(0, v) : Math.max(0, -v);
}

/** Where a stone of `side` lands when it enters from the bar with this die. */
export function entryPoint(side: Side, die: number): number {
  return side === "you" ? 25 - die : die;
}

/** True when every stone of `side` is in its home board and none is on the bar. */
export function allHome(b: Board, side: Side): boolean {
  if (b.bar[side] > 0) return false;
  const from = side === "you" ? 1 : 19;
  const to = side === "you" ? 6 : 24;
  let seen = 0;
  for (let p = from; p <= to; p++) seen += count(b, side, p);
  return seen === STONES - b.off[side];
}

/** Distance still to travel, in pips, bar stones counted as 25. */
export function pipCount(b: Board, side: Side): number {
  let pips = b.bar[side] * 25;
  for (let p = 1; p <= 24; p++) {
    const n = count(b, side, p);
    if (!n) continue;
    pips += n * (side === "you" ? p : 25 - p);
  }
  return pips;
}

function canLand(b: Board, side: Side, point: number): boolean {
  if (point < 1 || point > 24) return false;
  return count(b, other(side), point) < 2;
}

/** The single-die moves available to `side` with `die`, from the position as it stands. */
export function singleMoves(b: Board, side: Side, die: number): SingleMove[] {
  const moves: SingleMove[] = [];
  const home = side === "you" ? 6 : 19;
  const inHome = allHome(b, side);

  if (b.bar[side] > 0) {
    const entry = entryPoint(side, die);
    if (canLand(b, side, entry)) {
      moves.push({ from: "bar", to: entry, die, hit: count(b, other(side), entry) === 1 });
    }
    return moves; // a stone on the bar has to come in before anything else moves
  }

  for (let p = 1; p <= 24; p++) {
    if (count(b, side, p) === 0) continue;
    const dest = side === "you" ? p - die : p + die;

    // Bearing off.
    if (inHome) {
      const pastHome = side === "you" ? dest < 1 : dest > 24;
      if (pastHome) {
        const exact = side === "you" ? p === die : p === 25 - die;
        if (exact) {
          moves.push({ from: p, to: "off", die, hit: false });
          continue;
        }
        // A die larger than the point bears off the farthest stone, but only when no stone stands
        // farther back than the die itself.
        const farthest = side === "you"
          ? Math.max(...range(1, home).filter((q) => count(b, side, q) > 0))
          : Math.min(...range(home, 24).filter((q) => count(b, side, q) > 0));
        const reach = side === "you" ? farthest < die : 25 - farthest < die;
        if (reach && p === farthest) {
          moves.push({ from: p, to: "off", die, hit: false });
        }
        continue;
      }
    }

    if (dest >= 1 && dest <= 24 && canLand(b, side, dest)) {
      moves.push({ from: p, to: dest, die, hit: count(b, other(side), dest) === 1 });
    }
  }
  return moves;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

/** Apply one move to a copy of the board. */
export function applyMove(b: Board, side: Side, move: SingleMove): Board {
  const next: Board = { points: b.points.slice(), bar: { ...b.bar }, off: { ...b.off } };
  const s = sign(side);
  if (move.from === "bar") next.bar[side] -= 1;
  else next.points[index(move.from)] -= s;

  if (move.to === "off") {
    next.off[side] += 1;
    return next;
  }
  if (move.hit) {
    next.points[index(move.to)] += s; // remove the single opposing stone
    next.bar[other(side)] += 1;
  }
  next.points[index(move.to)] += s;
  return next;
}

function diceLeftAfter(dice: number[], used: number[]): number[] {
  const left = dice.slice();
  for (const d of used) {
    const at = left.indexOf(d);
    if (at >= 0) left.splice(at, 1);
  }
  return left;
}

/**
 * Every way `side` can play this turn, longest first.
 *
 * The rule that matters and is easy to get wrong: a player must use as many of the dice as they
 * can. So the search returns only the sequences that use the most dice; a shorter sequence is
 * offered only when no longer one exists. When a single die can be played and the two dice differ,
 * only the larger one is offered, which is the standard rule.
 */
export function sequences(b: Board, side: Side, dice: number[]): SingleMove[][] {
  let best: SingleMove[][] = [];
  let bestLength = 0;

  const walk = (b: Board, left: number[], played: SingleMove[]) => {
    if (played.length > bestLength) {
      bestLength = played.length;
      best = [played.slice()];
    } else if (played.length === bestLength && played.length > 0) {
      best.push(played.slice());
    }
    const seenDice = new Set<number>();
    for (const die of left) {
      if (seenDice.has(die)) continue;
      seenDice.add(die);
      for (const move of singleMoves(b, side, die)) {
        const nextBoard = applyMove(b, side, move);
        walk(nextBoard, diceLeftAfter(left, [die]), [...played, move]);
      }
    }
  };

  walk(b, dice, []);

  if (bestLength === 1) {
    const diceUsed = new Set(best.map((seq) => seq[0].die));
    if (diceUsed.size > 1) {
      const higher = Math.max(...diceUsed);
      best = best.filter((seq) => seq[0].die === higher);
    }
  }
  return dedupe(best);
}

function dedupe(seqs: SingleMove[][]): SingleMove[][] {
  const seen = new Set<string>();
  const out: SingleMove[][] = [];
  for (const seq of seqs) {
    const key = seq.map((m) => `${m.from}>${m.to}:${m.die}`).join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(seq);
  }
  return out;
}

/** Play a whole sequence out and settle the consequences: hits, a finished game, a passed turn. */
export function playSequence(state: GameState, seq: SingleMove[]): GameState {
  const next = cloneState(state);
  let board = next.board;
  for (const move of seq) board = applyMove(board, next.turn, move);
  next.board = board;
  next.history = [...next.history, ...seq];
  next.dice = diceLeftAfter(next.dice, seq.map((m) => m.die));
  return settle(next);
}

/** Check for a win, and otherwise hand the turn on when the dice are spent. */
function settle(state: GameState): GameState {
  const next = state;
  if (next.board.off.you >= STONES) {
    next.over = true;
    next.winner = "you";
    next.multiplier = multiplierFor(next.board, "you");
    next.dice = [];
    return next;
  }
  if (next.board.off.her >= STONES) {
    next.over = true;
    next.winner = "her";
    next.multiplier = multiplierFor(next.board, "her");
    next.dice = [];
    return next;
  }
  // The turn is over when the dice are spent, and also when a die is left that nothing can use: a
  // player who cannot play a remaining die forfeits it, and the other side rolls.
  if (next.dice.length === 0 || sequences(next.board, next.turn, next.dice).length === 0) {
    next.turn = other(next.turn);
    next.rolled = [];
    next.dice = [];
    next.passed = null;
  }
  return next;
}

/** A gammon is double, a backgammon triple: the loser took none off, or still has a stone in the
 *  winner's home board or on the bar. */
export function multiplierFor(b: Board, winner: Side): 1 | 2 | 3 {
  const loser = other(winner);
  if (b.off[loser] > 0) return 1;
  if (b.bar[loser] > 0) return 3;
  const from = winner === "you" ? 1 : 19;
  const to = winner === "you" ? 6 : 24;
  for (let p = from; p <= to; p++) if (count(b, loser, p) > 0) return 3;
  return 2;
}

/**
 * Start a turn: roll for whoever is on turn, and if the roll has no legal move at all, the turn
 * passes to the other side. The caller gets a state whose dice are ready to play.
 */
export function beginTurn(state: GameState, rng: () => number): GameState {
  if (state.over) return state;
  let next = cloneState(state);
  let skipped: Side | null = null;
  for (let guard = 0; guard < 4; guard++) {
    const roll = rollDice(rng);
    next.dice = roll[0] === roll[1] ? [roll[0], roll[0], roll[0], roll[0]] : roll.slice();
    next.rolled = roll.slice();
    if (sequences(next.board, next.turn, next.dice).length > 0) {
      next.passed = skipped;
      return next;
    }
    // Nothing to play: the other side rolls.
    skipped = next.turn;
    next.turn = other(next.turn);
    next.dice = [];
  }
  next.passed = skipped;
  return next;
}

/** How good the board looks for `side`, in one number. Bigger is better. */
export function evaluate(b: Board, side: Side): number {
  const foe = other(side);
  let score = 0;
  score += 120 * (b.off[side] - b.off[foe]);
  score -= 1.0 * pipCount(b, side);
  score += 1.0 * pipCount(b, foe);
  score += 28 * b.bar[foe];
  score -= 32 * b.bar[side];
  for (let p = 1; p <= 24; p++) {
    const mine = count(b, side, p);
    const theirs = count(b, foe, p);
    if (mine >= 2) score += 9 + (mine - 2) * 2; // a made point is a wall
    if (mine === 1) score -= 11; // a blot is a gift
    if (theirs >= 2) score -= 7;
    if (theirs === 1) score += 6;
  }
  return score;
}

/**
 * Her move. She looks at every legal way to play the roll and takes the one that leaves the board
 * looking best for her; among equals she keeps it varied so she does not play like a machine.
 */
export function chooseMove(state: GameState, rng: () => number, side: Side = state.turn): SingleMove[] {
  const options = sequences(state.board, side, state.dice);
  if (options.length === 0) return [];
  const scored = options.map((seq) => {
    let board = state.board;
    for (const move of seq) board = applyMove(board, side, move);
    return { seq, score: evaluate(board, side) };
  });
  const best = Math.max(...scored.map((s) => s.score));
  const near = scored.filter((s) => s.score >= best - 6);
  const pick = near[Math.min(near.length - 1, Math.floor(rng() * near.length))];
  return pick.seq;
}

/** Total stones of one side, wherever they are. Every transition keeps this at 15. */
export function stonesOnBoard(b: Board, side: Side): number {
  let n = b.bar[side] + b.off[side];
  for (let p = 1; p <= 24; p++) n += count(b, side, p);
  return n;
}

/** A stable key for the position, so a test can compare two boards without walking them. */
export function positionKey(s: GameState): string {
  return `${s.board.points.join(",")}|${s.board.bar.you},${s.board.bar.her}|${s.board.off.you},${s.board.off.her}|${s.turn}`;
}
