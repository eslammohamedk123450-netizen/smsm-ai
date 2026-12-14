// Parity, side A (run with deno): play seeded games through the TypeScript engine and print what happened.
//   deno run scripts/corner-parity-dump.ts > /tmp/parity.json
//   node scripts/corner-engine-parity.mjs /tmp/parity.json
//
// The page carries a plain-JavaScript port of the same rules (a page is one file and cannot import
// from the function tree), so this is the test that keeps the two honest: same seed, same dice,
// same legal options, same board after every ply.
import { beginTurn, newGame, playSequence, positionKey, sequences, type GameState } from "../supabase/functions/_shared/quiet_corner/backgammon.ts";

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const out: Array<{ seed: number; steps: Array<{ options: number; key: string }> }> = [];
for (let seed = 1; seed <= 40; seed++) {
  const rng = seeded(seed * 7919);
  let state: GameState = newGame();
  const steps: Array<{ options: number; key: string }> = [];
  for (let ply = 0; ply < 600; ply++) {
    state = beginTurn(state, rng);
    if (state.over) break;
    const options = sequences(state.board, state.turn, state.dice);
    if (!options.length) break;
    state = playSequence(state, options[0]);
    steps.push({ options: options.length, key: positionKey(state) });
    if (state.over) break;
  }
  out.push({ seed: seed * 7919, steps });
}
console.log(JSON.stringify(out));
