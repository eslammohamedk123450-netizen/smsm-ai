import { assertEquals } from "jsr:@std/assert@1";

// The gate's equivalence line, tested on a fixture repository.
//
// scripts/live_tip.sh refuses a publish when a function's recorded deploy sha is not in the checkout:
// passing blind is how five branches went through on 16 Dec. But a recorded sha can legitimately be a
// branch that was cut, deployed and never pushed, and then the door people use is unpublishable
// forever. scripts/deploy-equivalents.txt answers that: a recorded sha with no commit here names a
// commit that stands for the same content, and the gate uses the equivalent.
//
// That mechanism turns a refusal into a pass. A guard in the product that is wrong costs one reply; a
// gate that accepts the wrong sha costs every reply at once, and it does it silently - the run is green
// and the bytes that serve are not the bytes that were reviewed. So each of the four ways the line can
// be wrong is built here and watched refusing, and the one way it is meant to work is watched passing.
//
// Exit codes only, never the message: the wording of a refusal changes, and a test that reads the
// sentence breaks on a copy edit while the check underneath it stays wrong.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/live_tip.sh`;

function git(cwd: string, ...args: string[]): { code: number; out: string } {
  const result = new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

function commit(dir: string, file: string, subject: string): string {
  Deno.writeTextFileSync(`${dir}/${file}`, `${subject}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", subject);
  return git(dir, "rev-parse", "HEAD").out;
}

/** A sha no clone has: the recorded deploy of a branch that was cut and never pushed. */
const MISSING = "1be9eaf0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".slice(0, 40);
const OTHER = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

type Fixture = {
  dir: string;
  /** The commit the publish is checked against. */
  target: string;
  /** A commit in the checkout that is NOT in the target's history. */
  outside: string;
  /** The recorded sha the shas file names: absent from the checkout. */
  missing: string;
  shas: string;
};

/**
 * A repo with a live tip, a target that contains it, a commit that is in the checkout but not in the
 * target's history, and a recorded sha nobody has.
 */
function fixture(): Fixture {
  const dir = Deno.makeTempDirSync({ prefix: "live-tip-equivalence-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  commit(dir, "a.txt", "A");
  const live = commit(dir, "b.txt", "B is the live tip");
  git(dir, "checkout", "-q", "-b", "work", live);
  const target = commit(dir, "c.txt", "C is the change being published");
  // A commit that exists here and is in no publish: a dev-only commit is the everyday case.
  git(dir, "checkout", "-q", "-b", "elsewhere", live);
  const outside = commit(dir, "d.txt", "D is on another branch");
  git(dir, "checkout", "-q", "work");
  // The shas file names the absent sha, the way .git/deploy-shas.txt names a branch that was cut.
  const shas = `${dir}/deploy-shas.txt`;
  Deno.writeTextFileSync(shas, `${MISSING} telegram-webhook\n`);
  Deno.mkdirSync(`${dir}/scripts`, { recursive: true });
  return { dir, target, outside, missing: MISSING, shas };
}

/** Write the equivalence file the way the gate reads it, and run the check against the target. */
function check(f: Fixture, lines: string[] | null, target = f.target): { code: number; out: string } {
  const file = `${f.dir}/scripts/deploy-equivalents.txt`;
  if (lines === null) {
    try {
      Deno.removeSync(file);
    } catch {
      // No file is the state before anyone needed a line: the same refusal as before.
    }
  } else {
    Deno.writeTextFileSync(file, `${lines.join("\n")}\n`);
  }
  const result = new Deno.Command("sh", {
    args: [SCRIPT, f.dir, target],
    cwd: f.dir,
    env: { DEPLOYED_SHAS_FILE: f.shas },
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  const out = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  return { code: result.code, out: out.trim() };
}

Deno.test("a verified equivalent lets a publish through when the recorded sha is not here", () => {
  const f = fixture();
  const run = check(f, [`${f.missing} ${f.target} rebuilt as the live tip plus the one change`]);
  assertEquals(run.code, 0, `the equivalence line did not carry the publish: ${run.out}`);
});

Deno.test("with no equivalence line the absent recorded sha is refused, exactly as before", () => {
  const f = fixture();
  assertEquals(check(f, null).code, 1);
  // An empty file is not a line either: a header-only file must refuse the same way.
  assertEquals(check(f, ["# a recorded sha and the commit that stands for it"]).code, 1);
});

Deno.test("an equivalence that names a sha this checkout does not have is refused", () => {
  const f = fixture();
  const run = check(f, [`${f.missing} ${OTHER} this sha is in no clone either`]);
  assertEquals(run.code, 1, `a line naming an absent equivalent passed: ${run.out}`);
});

Deno.test("an equivalence that names a commit outside the change's history is refused", () => {
  const f = fixture();
  // The commit exists here, so the "is it in the checkout" half passes and only the ancestry half can
  // refuse it. That is the half that stops a publish from silently reverting what serves.
  const run = check(f, [`${f.missing} ${f.outside} present, but not in this publish`]);
  assertEquals(run.code, 1, `an equivalent outside the change's history passed: ${run.out}`);
  // And the same line against a target that does contain it passes, so the refusal above is the
  // ancestry and not the fixture refusing everything.
  assertEquals(check(f, [`${f.missing} ${f.outside} present, and this target contains it`], "elsewhere").code, 0);
});
