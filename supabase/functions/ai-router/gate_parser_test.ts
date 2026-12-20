// The gate's own parser, which is where the rollback door was closed.
//
// On 20 Dec the header documented --rollback, the guards below the parser used rollback_flag, and the
// case statement had no --rollback arm: the flag printed the usage and exited 2, so the rollback path
// could never run and its tests were green on a script nobody could reach. A door described in a
// document and closed in the code is the failure this file exists to catch, and the way it went
// unnoticed is that nothing ever called the gate with the flag.
//
// So these cases call gate.sh itself, and read exit codes rather than sentences: an unknown flag is a
// usage error (2), and a flag the gate knows but was given without what it needs answers 3. The three
// cases below are the parser's, which run before any git or deno work, so they hold anywhere.

const HERE = new URL(".", import.meta.url).pathname;
const GATE = `${HERE}../../../scripts/gate.sh`;

function gate(...args: string[]): { code: number; out: string } {
  const result = new Deno.Command("bash", { args: [GATE, ...args], stdout: "piped", stderr: "piped" }).outputSync();
  const out = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  return { code: result.code, out: out.trim() };
}

Deno.test("the gate parses --rollback and asks for the function it belongs to", () => {
  const r = gate("--rollback");
  if (r.code !== 3) throw new Error(`expected 3 (a known flag missing its function), got ${r.code}:\n${r.out}`);
});

Deno.test("the gate parses --rollback on a working tree and refuses it as a publish", () => {
  const r = gate("--worktree", "--rollback");
  if (r.code !== 3) throw new Error(`expected 3 (a rollback is not a working-tree gate), got ${r.code}:\n${r.out}`);
});

Deno.test("a flag the gate does not know is still a usage error", () => {
  const r = gate("--rollback-typo");
  if (r.code !== 2) throw new Error(`expected 2 (usage), got ${r.code}:\n${r.out}`);
});
