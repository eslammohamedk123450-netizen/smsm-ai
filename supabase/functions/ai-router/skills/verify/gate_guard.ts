/**
 * The committed gate is the only proof the tree carries, so a run may never leave it changed
 * unless the run finished.
 *
 * run.ts writes a placeholder gate before it runs anything - every skill "verified", no tests, the
 * fingerprint "bootstrap" - so that a lane's own tests can see the family they are proving. That
 * placeholder is a fake by construction, and it is safe only while it cannot outlive the run.
 * Restoring it in a catch block was not enough: the anonymous-test guard answers with Deno.exit(2),
 * which skips the catch, so a refused run left the tree holding a gate that claims every skill is
 * proven by nothing. A lane that committed that tree would ship exactly the fake this file exists
 * to prevent, and it would look like a real regeneration.
 *
 * Every exit in run.ts therefore goes through `finish`, and `finish` puts the previous file back
 * unless the real gate has already been written. `write` and `exit` are injected so a test can
 * drive the exit path in-process, where a real Deno.exit would take the test runner down with it.
 */
export type GateGuard = {
  /** The real gate is on disk: a later exit must not put the placeholder's predecessor back. */
  settle(): void;
  /** Put the previous file back, if the run has not settled. Returns whether it wrote. */
  restore(): boolean;
  /** Restore when unsettled, then exit. The only way out of run.ts. */
  finish(code: number): never;
};

export function guardGateFile(
  path: string,
  previousSource: string,
  io: {
    write: (path: string, source: string) => void;
    exit: (code: number) => never;
  },
): GateGuard {
  let settled = false;
  const restore = (): boolean => {
    if (settled) return false;
    io.write(path, previousSource);
    return true;
  };
  return {
    settle() {
      settled = true;
    },
    restore,
    finish(code: number): never {
      restore();
      return io.exit(code);
    },
  };
}

/**
 * The refusal for a test in `tests/` that names no skill. It is a refusal, not a warning: a test
 * there exists to prove one skill, and a run that keeps going would write a gate whose entries
 * attribute that test to nothing.
 */
export function refuseAnonymousTests(names: readonly string[], guard: GateGuard): never {
  console.error("these tests name no skill, so they prove nothing about one:");
  for (const name of names) console.error(`  - ${name}`);
  console.error('name a test after the skill it proves: "<skill.id>: <what it proves>"');
  return guard.finish(2);
}
