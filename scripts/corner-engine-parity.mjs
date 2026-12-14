#!/usr/bin/env node
// The two طاولة engines have to agree.
//
// The rules are written twice on purpose: once as TypeScript for the bot
// (supabase/functions/_shared/quiet_corner/backgammon.ts) and once inside the corner page, because a
// page on this site is a single file and cannot import from the function tree. Two copies of a rule
// set drift, and a drift here means his stones move differently on his phone than they do in the bot.
//
// So this script takes the engine out of the page between its markers, plays the same seeded games
// that the TypeScript dump played, and compares the number of legal options and the board after every
// single ply. Any difference is printed with the seed and the ply.
//
//   deno run scripts/corner-parity-dump.ts > /tmp/parity.json
//   node scripts/corner-engine-parity.mjs /tmp/parity.json
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, "..", "marketing", "solina", "corner", "index.html");
const dumpPath = process.argv[2];
if (!dumpPath) {
  console.error("usage: node scripts/corner-engine-parity.mjs <deno-parity-dump.json>");
  process.exit(2);
}

const html = readFileSync(PAGE, "utf8");
const begin = html.indexOf("/* CORNER-ENGINE-BEGIN");
const end = html.indexOf("/* CORNER-ENGINE-END */");
if (begin < 0 || end < 0) {
  console.error("the corner page has no CORNER-ENGINE markers, so there is nothing to compare");
  process.exit(1);
}
const source = html.slice(begin, end);
const CornerBg = new Function(`${source}\nreturn CornerBg;`)();

const dump = JSON.parse(readFileSync(dumpPath, "utf8"));

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let bad = 0;
let plies = 0;
for (const game of dump) {
  const rng = seeded(game.seed);
  let state = CornerBg.newGame();
  for (let ply = 0; ply < game.steps.length; ply++) {
    state = CornerBg.beginTurn(state, rng);
    if (state.over) break;
    const options = CornerBg.sequences(state.board, state.turn, state.dice);
    const expected = game.steps[ply];
    if (options.length !== expected.options) {
      console.log(`FAIL seed ${game.seed} ply ${ply}: ${options.length} legal lines in the page, ${expected.options} in the function`);
      bad++;
      break;
    }
    state = CornerBg.playSequence(state, options[0]);
    const key = CornerBg.positionKey(state);
    if (key !== expected.key) {
      console.log(`FAIL seed ${game.seed} ply ${ply}: board differs\n  page: ${key}\n  fn:   ${expected.key}`);
      bad++;
      break;
    }
    plies++;
    if (state.over) break;
  }
}

if (bad) {
  console.error(`\n${bad} of ${dump.length} games disagree between the page and the function.`);
  process.exit(1);
}
console.log(`ok: the page and the function played the same ${dump.length} games over ${plies} plies, board for board.`);
