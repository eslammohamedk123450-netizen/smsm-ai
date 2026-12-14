// The `Deno` global a .ts test in this repo actually reaches for, on node.
//
// Supported: test, readTextFile, readTextFileSync, readDir, readDirSync, env.
// Anything else throws by name, on purpose: a test that needs Deno.serve or Deno.NetAddr cannot be
// faked, and a shim that quietly did nothing would report a broken test as green.
import { readFile, readFileSync, readdir, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type RegisteredTest = { name: string; fn: () => unknown };

const registered: RegisteredTest[] = [];

function pathOf(target: string | URL): string {
  return typeof target === "string" ? target : fileURLToPath(target);
}

const SUPPORTED = new Set(["test", "readTextFile", "readTextFileSync", "readDir", "readDirSync", "env"]);

const deno = {
  test(name: string, fn: () => unknown) {
    if (typeof fn !== "function") throw new Error(`Deno.test("${name}") needs a function`);
    registered.push({ name, fn });
  },
  async readTextFile(target: string | URL): Promise<string> {
    return await new Promise((resolve, reject) => {
      readFile(pathOf(target), "utf8", (error, data) => (error ? reject(error) : resolve(data)));
    });
  },
  readTextFileSync(target: string | URL): string {
    return readFileSync(pathOf(target), "utf8");
  },
  async *readDir(target: string | URL) {
    const entries = await new Promise<import("node:fs").Dirent[]>((resolve, reject) => {
      readdir(pathOf(target), { withFileTypes: true }, (error, data) => (error ? reject(error) : resolve(data)));
    });
    for (const entry of entries) {
      yield { name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory(), isSymlink: entry.isSymbolicLink() };
    }
  },
  *readDirSync(target: string | URL) {
    const entries = readdirSync(pathOf(target), { withFileTypes: true });
    for (const entry of entries) {
      yield { name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory(), isSymlink: entry.isSymbolicLink() };
    }
  },
  env: {
    get: (key: string): string | undefined => process.env[key],
    set: (key: string, value: string): void => { process.env[key] = value; },
    // Four skill tests delete a key to prove the "no key of its own" path, and a shim without delete
    // reported them as failures of the code rather than of the runner.
    delete: (key: string): void => { delete process.env[key]; },
    has: (key: string): boolean => process.env[key] !== undefined,
    toObject: (): Record<string, string> => ({ ...process.env } as Record<string, string>),
  },
};

export function installDenoGlobal(): void {
  const shim = new Proxy(deno, {
    get(target, property, receiver) {
      if (typeof property === "string" && !SUPPORTED.has(property)) {
        return () => {
          throw new Error(`Deno.${property} is not supported by the shim; this test cannot run outside Deno`);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  (globalThis as { Deno?: unknown }).Deno = shim;
}

/** Run every registered test in order, and report the failures by name. */
export async function runRegisteredTests(): Promise<{ total: number; passed: number; failures: string[] }> {
  const failures: string[] = [];
  let passed = 0;
  for (const { name, fn } of registered) {
    try {
      await fn();
      passed += 1;
    } catch (error) {
      const message = error instanceof Error ? `${error.message}` : String(error);
      failures.push(`${name} :: ${message.split("\n")[0]}`);
    }
  }
  return { total: registered.length, passed, failures };
}
