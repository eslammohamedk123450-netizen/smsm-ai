# Run the Deno-style .ts tests with node

`node --experimental-transform-types scripts/deno-shim/run.mjs` — no arguments runs every `*_test.ts` under `supabase/functions`; pass files or directories to narrow it.

Why it exists: this repo's `.ts` tests are Deno tests (`Deno.test` + `https://deno.land/std/.../assert/mod.ts`), and a lane without Deno could not run them, so tests shipped that had never executed. This maps those two pieces onto node's own test and assert so any lane can run them where it stands. The `.mjs` tests need none of this — they are `node:test` files and run with `node --experimental-strip-types --test <file>`.

It fails loudly, on purpose: a failed assertion, a file that throws while loading, a file that registers no tests, or a timeout all produce a non-zero exit and a line naming the file and the test. Nothing is softened.

What it does not do: it does not emulate Deno. `Deno.serve`, `Deno.NetAddr` and anything else outside `test`, `readTextFile`, `readTextFileSync`, `readDir`, `readDirSync` and `env` throw by name, so a test that needs them fails here instead of passing without doing its work.

## What it found on its first run (release/v1, 6daaa5e8)

`supabase/functions/_shared`: 102 of 109 files run, 855 of 857 tests pass. The seven failures are named, not swallowed:

- 20 files imported `jsr:@std/assert` as well as the deno.land URL; both are mapped, which is why that number is 102 and not 84.
- `npm:` import (1 file), a `.md` imported as a module (1 file), a TypeScript parameter property that node's strip-only mode refuses (1 file): each fails on load with the reason printed.
- one file timed out at the per-file cap, one registered no tests.
- **two real test failures**, both present at release/v1 before any of this: `who made it names the founder by first name only` (the creator answer still carries the full name) and `the model's vault tools list, mint links and ask - they never read a value` (a deep-equal mismatch). They are worth a look on their own; the runner only reported them.

## One prerequisite for two files

`media_content_test.ts` (and `tool_need.test.ts`, which imports the same module) reaches
`npm:fflate` and `npm:pdfjs-dist` through `_shared/media_content.ts`. Deno fetches those itself; node
resolves them from the repo's `node_modules`, so install them once where you run this:

    npm install --no-save fflate@0.8.2 pdfjs-dist@4.10.38

Without them those two files fail on load with "Cannot find package", which is loud and correct. They
are not in `package.json` because adding a dependency to the manifest is a change to what the project
ships, and that is not this tool's call.

## Known limits

- `Deno.serve`, `Deno.NetAddr` and anything else outside the list above throw by name, so those tests fail here rather than pass without doing their work.
- `npm:` specifiers, importing a `.md` as a module, and TypeScript parameter properties are outside node's strip-only mode; those files fail on load with the reason printed.
- A file that registers no tests counts as a failure, because a test file that silently does nothing is the failure this tool exists to prevent.
