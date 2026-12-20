// Every migration needs a way back, and the gate has to say so before the migration lands.
//
// On 20 Dec three migrations were applied and the gate was green, because step 6 checks that every
// rollback file that exists is a closed statement - it counts what it can see, not what is missing. A
// check that reports on the files it found is green about something other than the question.
//
// The three directions are the rule: a new migration without a rollback is red, one written down in the
// list is green, one with a rollback file is green. Read as exit codes, on a fixture repository, because
// the case that matters is the one the real tree does not have today.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/migration_rollbacks.sh`;

function run(repo: string): { code: number; out: string } {
  const r = new Deno.Command("bash", { args: [SCRIPT, "--repo", repo], cwd: repo, stdout: "piped", stderr: "piped" }).outputSync();
  const dec = new TextDecoder();
  return { code: r.code, out: (dec.decode(r.stdout) + dec.decode(r.stderr)).trim() };
}

function fixture(opts: { migrations: string[]; rollbacks: string[]; baseline?: string[]; header?: number }): string {
  const dir = Deno.makeTempDirSync({ prefix: "migration-rollbacks-" });
  Deno.mkdirSync(`${dir}/supabase/migrations`, { recursive: true });
  Deno.mkdirSync(`${dir}/supabase/rollbacks`, { recursive: true });
  Deno.mkdirSync(`${dir}/scripts`, { recursive: true });
  for (const m of opts.migrations) Deno.writeTextFileSync(`${dir}/supabase/migrations/${m}.sql`, "select 1;\n");
  for (const r of opts.rollbacks) Deno.writeTextFileSync(`${dir}/supabase/rollbacks/${r}.sql`, "select 1;\n");
  if (opts.baseline) {
    const header = opts.header ?? opts.baseline.length;
    const lines = [`# baseline ${header}`].concat(opts.baseline.map((v) => `${v} predates the rule`));
    Deno.writeTextFileSync(`${dir}/scripts/migrations-without-rollback.txt`, lines.join("\n") + "\n");
  }
  return dir;
}

Deno.test("a new migration with no rollback is red", () => {
  const dir = fixture({ migrations: ["20260101000000_a", "20260102000000_b"], rollbacks: ["20260101000000_a_rollback"] });
  const r = run(dir);
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});

Deno.test("a migration written down in the list is green", () => {
  const dir = fixture({
    migrations: ["20260101000000_a", "20260102000000_b"],
    rollbacks: ["20260101000000_a_rollback"],
    baseline: ["20260102000000"],
  });
  const r = run(dir);
  if (r.code !== 0) throw new Error(`expected a pass, got ${r.code}:\n${r.out}`);
});

Deno.test("a migration with a rollback file is green", () => {
  const dir = fixture({ migrations: ["20260101000000_a"], rollbacks: ["20260101000000_a_rollback"] });
  const r = run(dir);
  if (r.code !== 0) throw new Error(`expected a pass, got ${r.code}:\n${r.out}`);
});

Deno.test("the list may only shrink: more entries than its header says is red", () => {
  const dir = fixture({
    migrations: ["20260101000000_a", "20260102000000_b"],
    rollbacks: [],
    baseline: ["20260101000000", "20260102000000"],
    header: 1,
  });
  const r = run(dir);
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});
