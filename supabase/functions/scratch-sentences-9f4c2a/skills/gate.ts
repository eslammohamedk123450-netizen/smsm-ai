// The gate between a skill and the planner.
//
// A skill is offered to the planner only when its own tests pass. `skills/verify/run.ts` runs every
// test, then writes `registry-gate.ts`; `registry.ts` reads that file and splits the families into
// live skills (offered) and blocked ones (not offered, with a reason the app can show). Nothing else
// writes the gate, so "it is registered" and "its test passed" cannot drift apart.
//
// The gate is decided on the source tree, not inside the deployed bundle: a minifier rewrites
// `String(skill.run)`, so a runtime fingerprint check would block every skill in production. The
// fingerprint below is therefore used by the runner and by `skills_verify.ts` (both run on source),
// and the runtime trusts only the id list the runner wrote.
import type { SkillSpec } from "./types.ts";

export type RefusalReason =
  /** No test names this skill, so nothing was proven. */
  | "no_test"
  /** Its test ran and failed. */
  | "test_failed"
  /** The gate's own self-tests failed, so no skill can be trusted this run. */
  | "infra_failed";

export interface GateEntry {
  id: string;
  /** sha256 over the skill's behavioural surface plus the test files that cover it. */
  fingerprint: string;
  /** Every test name that was run for this skill, in the order it ran. */
  tests: string[];
  /** The test files those tests live in, by basename. The freshness check reads exactly these. */
  files: string[];
  at: string;
}

export interface GateRefusal {
  id: string;
  reason: RefusalReason;
  tests: string[];
  /** The first failing assertion, trimmed. Empty when the skill simply has no test. */
  detail: string;
}

export interface GateFile {
  version: number;
  generatedAt: string;
  /** Wall time of the whole test run, milliseconds. */
  runMs: number;
  deno: string;
  verified: GateEntry[];
  refused: GateRefusal[];
}

export const GATE_VERSION = 1;

/** A test proves a skill by naming it: "document.word: builds a real docx". Two of the family lanes
 *  wrote "<id> <what it proves>" without the colon, so the id may be followed by a colon or a space,
 *  and a name may prove more than one skill: "gmail.mark_read and gmail.mark_unread: flip only the
 *  UNREAD label" proves both. */
export const SKILL_TEST_SEPARATOR = ": ";

/** Tests named with this prefix prove the gate itself, not a skill. */
export const INFRA_TEST_PREFIX = "gate: ";

/**
 * The skills a test name proves. A name proves a skill when the id starts the name or follows
 * " and ", and is followed by a colon or a space. The longest ids are tried first, so a shorter id
 * never claims a name a longer one already covers, and an id that is only a prefix of a longer word
 * ("document.words") proves nothing.
 */
export function skillIdsNamedBy(name: string, ids: Iterable<string>): string[] {
  const found: string[] = [];
  for (const id of [...ids].sort((a, b) => b.length - a.length)) {
    const at = name.indexOf(id);
    if (at === -1) continue;
    const before = name.slice(0, at);
    if (before !== "" && !before.endsWith(" and ")) continue;
    const next = name.slice(at + id.length, at + id.length + 1);
    if (next !== ":" && next !== " ") continue;
    if (found.some((taken) => taken.startsWith(id))) continue;
    found.push(id);
  }
  return found;
}

/** The one skill a test name belongs to, or null when it names none. */
export function skillIdOfName(name: string, ids: Iterable<string>): string | null {
  return skillIdsNamedBy(name, ids)[0] ?? null;
}

/**
 * What the tests actually exercise: the runner, the schema the planner is given, the instruction a
 * model skill follows, and the code of a built skill. Anything here changing means the proof is
 * stale, so the skill has to be tested again before it is registered.
 */
export function specFingerprint(skill: SkillSpec, testSources: string[]): string {
  const surface = {
    id: skill.id,
    runner: skill.runner,
    effect: skill.effect,
    status: skill.status,
    required: skill.required,
    props: skill.props,
    instruction: skill.instruction ?? null,
    maxInput: skill.maxInput ?? null,
    needs: skill.needs ?? [],
    run: typeof skill.run === "function" ? String(skill.run) : null,
    tests: [...testSources].sort(),
  };
  return sha256Hex(JSON.stringify(surface));
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;

/** Sync sha256, so the registry and the runner can fingerprint without an await. */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const length = bytes.length;
  const padded = new Uint8Array((((length + 9) + 63) >> 6) << 6);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 4294967296), false);
  view.setUint32(padded.length - 4, bits >>> 0, false);

  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (k + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + k) >>> 0;
  }

  let hex = "";
  for (const word of h) hex += word.toString(16).padStart(8, "0");
  return hex;
}
