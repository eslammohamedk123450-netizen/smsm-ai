import { assertEquals } from "jsr:@std/assert@1";

// The gate's equivalence line, on the other source: the per-function deploy records.
//
// scripts/live_tip.sh reads two sources of what is deployed - the shas file and one record per function
// under the git dir's deploy/ - and both refuse a sha the checkout does not have. The equivalence line
// was wired into the shas file only, so the same defect from the other source still stopped a publish.
// A recorded deploy can be a branch that was cut, deployed and never pushed; when that record is the
// only one for a function, the door people use is unpublishable for good.
//
// The mechanism turns a refusal into a pass, so the four ways it can be wrong are built here and
// watched refusing, the way the shas-file half is. Exit codes only, never the message: the wording of a
// refusal changes and a test that reads the sentence breaks on a copy edit while the check stays wrong.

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

/** A sha no clone has: a branch cut, deployed, and never pushed. */
const MISSING = "1be9eaf0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".slice(0, 40);
const OTHER = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

type Fixture = {
  dir: string;
  target: string;
  outside: string;
  missing: string;
  records: string;
};

function fixture(): Fixture {
  const dir = Deno.makeTempDirSync({ prefix: "live-tip-records-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  commit(dir, "a.txt", "A");
  const live = commit(dir, "b.txt", "B is the live tip");
  git(dir, "checkout", "-q", "-b", "work", live);
  const target = commit(dir, "c.txt", "C is the change being published");
  git(dir, "checkout", "-q", "-b", "elsewhere", live);
  const outside = commit(dir, "d.txt", "D is on another branch");
  git(dir, "checkout", "-q", "work");
  Deno.mkdirSync(`${dir}/scripts`, { recursive: true });
  // One record per function, first line's first field the sha: the shape the deploy wrapper writes.
  const records = `${dir}/deploy-records`;
  Deno.mkdirSync(records, { recursive: true });
  Deno.writeTextFileSync(`${records}/telegram-webhook.txt`, `${MISSING} telegram-webhook\n`);
  return { dir, target, outside, missing: MISSING, records };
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
    // No shas file, so the check falls through to the per-function records - the source under test.
    env: { DEPLOYED_SHAS_FILE: `${f.dir}/no-such-shas.txt`, DEPLOY_RECORDS_DIR: f.records },
    cwd: f.dir,
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  const out = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  return { code: result.code, out: out.trim() };
}

Deno.test("a record whose sha is absent passes on a verified equivalent", () => {
  const f = fixture();
  const run = check(f, [`${f.missing} ${f.target} rebuilt as the live tip plus the one change`]);
  assertEquals(run.code, 0, `the equivalence line did not carry the record: ${run.out}`);
});

Deno.test("a record whose sha is absent is refused with no equivalence line", () => {
  const f = fixture();
  assertEquals(check(f, null).code, 1);
  assertEquals(check(f, ["# a recorded sha and the commit that stands for it"]).code, 1);
});

Deno.test("a record's equivalence that names a sha this checkout does not have is refused", () => {
  const f = fixture();
  const run = check(f, [`${f.missing} ${OTHER} this sha is in no clone either`]);
  assertEquals(run.code, 1, `a line naming an absent equivalent passed on a record: ${run.out}`);
});

Deno.test("a record's equivalence outside the change's history is refused", () => {
  const f = fixture();
  const run = check(f, [`${f.missing} ${f.outside} present, but not in this publish`]);
  assertEquals(run.code, 1, `an equivalent outside the change's history passed on a record: ${run.out}`);
  // The same line against a target that contains it passes, so the refusal is the ancestry check.
  assertEquals(check(f, [`${f.missing} ${f.outside} present, and this target contains it`], "elsewhere").code, 0);
});
