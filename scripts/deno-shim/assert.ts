// The Deno std assert API, on node's own assert, so a .ts test can run where Deno is not installed.
//
// Every function here delegates to node:assert/strict. Nothing is softened: a failed assertion throws
// and the runner counts the file as failed. A message may be a string or a function, as in Deno std.
import nodeAssert from "node:assert/strict";

type Message = string | (() => string) | undefined;

function text(message: Message): string | undefined {
  if (typeof message === "function") return message();
  return message;
}

export function assert(condition: unknown, message?: Message): asserts condition {
  nodeAssert.ok(condition, text(message));
}

export function assertEquals<T>(actual: T, expected: T, message?: Message): void {
  nodeAssert.deepEqual(actual, expected, text(message));
}

export function assertNotEquals<T>(actual: T, expected: T, message?: Message): void {
  nodeAssert.notDeepEqual(actual, expected, text(message));
}

export function assertStrictEquals<T>(actual: T, expected: T, message?: Message): void {
  nodeAssert.strictEqual(actual, expected, text(message));
}

export function assertNotStrictEquals<T>(actual: T, expected: T, message?: Message): void {
  nodeAssert.notStrictEqual(actual, expected, text(message));
}

export function assertStringIncludes(actual: string, expected: string, message?: Message): void {
  nodeAssert.ok(
    typeof actual === "string" && actual.includes(expected),
    text(message) ?? `expected "${String(actual)}" to include "${expected}"`,
  );
}

export function assertMatch(actual: string, expected: RegExp, message?: Message): void {
  nodeAssert.match(actual, expected, text(message));
}

export function assertFalse(actual: unknown, message?: Message): void {
  nodeAssert.ok(!actual, text(message) ?? "expected a falsy value");
}

export function assertExists<T>(actual: T, message?: Message): asserts actual is NonNullable<T> {
  nodeAssert.ok(actual !== null && actual !== undefined, text(message) ?? "expected a value");
}

export function assertThrows(fn: () => unknown, ...rest: unknown[]): unknown {
  return nodeAssert.throws(fn, ...(rest as []));
}

export function assertRejects(fn: () => Promise<unknown>, ...rest: unknown[]): Promise<unknown> {
  return nodeAssert.rejects(fn, ...(rest as []));
}

export function fail(message?: Message): never {
  nodeAssert.fail(text(message) ?? "fail");
}
