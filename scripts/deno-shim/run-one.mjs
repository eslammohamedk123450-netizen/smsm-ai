// One test file, one process: a load error or a crash in one file cannot take the run down with it.
import { pathToFileURL } from "node:url";
import { runRegisteredTests } from "./deno.ts";

const file = process.argv[2];
const report = (payload) => {
  process.stdout.write(`__SHIM_RESULT__${JSON.stringify(payload)}\n`);
};

try {
  await import(pathToFileURL(file).href);
} catch (error) {
  report({ file, loaded: false, total: 0, passed: 0, failures: [`load: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`] });
  process.exit(1);
}

const result = await runRegisteredTests();
report({ file, loaded: true, ...result });
process.exit(result.failures.length === 0 && result.total > 0 ? 0 : 1);
